# Deploying examprep

Stage 1 hosting: a Hostinger KVM 2 VPS (2 vCPU, 7.7 GB RAM, 96 GB disk, Ubuntu 26.04) set up for several projects side by side; Sprengal ERP is planned to join it. This setup follows Kalpana's deploy design (host Nginx, one deploy user per project, images tagged with the commit SHA, automatic rollback) and never touches the other projects. The server's shared rules and port ranges are in `/srv/README.md` on the server.

| Instance          | Branch | Server directory   | Loopback ports                                           |
| ----------------- | ------ | ------------------ | -------------------------------------------------------- |
| Production (live) | `main` | `/srv/examprep`    | admin 3022 · API 3023/3024 · Prefect 3026 · creator 3027 |
| Staging (qa)      | `dev`  | `/srv/examprep_qa` | admin 3032 · API 3033/3034 · Prefect 3036 · creator 3037 |

Reserved for later services: 3021 web, 3025 realtime (qa: 3031, 3035).

Port ranges on the server: examprep 3021–3039, Sprengal ERP 3041–3049 (planned), the next project 3051–3059.

## How it fits together

```
Internet ──▶ Cloudflare (proxied) ──443──▶ Nginx (host, shared, Let's Encrypt)
                                             │ api.<domain>    → API replicas 3023 + 3024
                                             │ <domain>/admin  → redirect to admin.<domain>
                                             │ admin.<domain>  → admin 3022, and its /api/auth/*,
                                             │                   /admin/v1/* → API replicas
                                             ▼
        docker compose project "examprep" (/srv/examprep), "examprep_qa" alike
          api-a, api-b  Hono API, 2 replicas, non-root, read-only filesystem, loopback only
          admin         Next.js admin panel, non-root, read-only filesystem, loopback only
          prefect       Prefect server (schedules, run history); dashboard on loopback only
          engine        content engine: serves and runs the scheduled jobs; lowest CPU priority
          realtime      live quizzes (Socket.IO, same image as the API); /socket.io/ via Nginx
          worker        background jobs (BullMQ): outbox relay, tests, leaderboards
          browser       headless Chromium (playwright run-server) for JavaScript-only sources;
                        alone on its own network with the engine: no route to the data services
          pgbouncer     connection pooler (transaction mode)
          postgres      Postgres 17 + pgvector (+ the prefect database), internal network only
          redis         sessions, rate limits, queues; password; internal network only
          migrate       one-off: prisma migrate deploy (connects to Postgres directly)
```

The admin reaches the API through its own domain:

- The staff session cookie is host-only on the admin domain (`__Secure-` prefixed, HttpOnly).
- No CORS is involved, and the admin's security policy allows contacting only its own origin.
- One admin image serves both qa and live.

**Least privilege:** each container receives only the variables it needs. The API never sees the Claude key, and the engine never sees the auth secret.

**Resource limits:** every container has CPU and memory limits (see `docker-compose.prod.yml`), so this stack can never starve the other projects. The engine also has the lowest CPU priority.

## Release flow

```
feature/* ──PR──▶ dev ──push──▶ CI → images → deploy to qa (automatic, once DEPLOY_ENABLED=true)
                   │
                   └──PR──▶ main ──push──▶ CI → images (sha-tagged)
                                    Actions → Deploy → production (manual click)
```

A release is six images: `api`, `migrate`, `admin`, `creator`, `engine`, `browser` (`ghcr.io/<owner>/examprep/<image>:<sha>`).

**CI** (every PR, and again before every release) runs:

- format, lint, typecheck, unit tests
- migrations on an empty database, the drift check, the production seed, integration tests (real Postgres + Redis), the content-engine checks (ruff, mypy, pytest), build, shellcheck, the compose-file check
- **an end-to-end run of `deploy.sh` on a Linux runner with all five images:**
  1. first deploy: the admin answers, Prefect is healthy, and the engine has registered all its jobs
  2. a second release while polling that at least one API replica always answers (no downtime)
  3. rollback
  4. backup and maintenance

**Every deploy** (`scripts/deploy.sh`):

1. Pull the four images with the job's short-lived token.
2. Start the data services and the Prefect server, creating its database on first use.
3. Back up the database (except on the first deploy).
4. Run migrations.
5. Run the seed on the first deploy.
6. Roll out:
   - `api-a`, then `api-b`, each passing `/ready` before the next
   - the admin, which must answer
   - the engine, which must stay running; a job in progress gets 120 s to finish its current step
7. If anything fails, put the previous release back automatically.

**Rollback:** run Deploy again with an older SHA, or on the server run `/srv/examprep/scripts/rollback.sh [sha]`. Migrations are not reverted, so write them backward-compatible: add first, and drop or rename in a later release.

## One-time setup

**Prerequisites:**

- **Domain:** `jagoronapp.in`, bought at Hostinger on 2026-12-27, for the live instance. qa stays on sslip.io names, which resolve to the IP written in them and get normal Let's Encrypt certificates: `https://qa-admin.189-72-185-45.sslip.io` and `https://qa-api.189-72-185-45.sslip.io` (set up on 2026-11-29; installed tester APKs have that address built in).

### 0. Base server setup (once per server, done on 2026-11-29)

`deploy/server/setup-server.sh` prepares a fresh Ubuntu server for any number of projects. Run it as root, in two steps so you can't lock yourself out:

```bash
sudo bash setup-server.sh base ops
```

```bash
ssh ops@<vps-ip> 'sudo -n true && docker ps'
```

```bash
sudo bash setup-server.sh lock-ssh ops
```

It sets up:

- **Access:** the admin user `ops` (root's SSH keys, passwordless sudo, docker group). After `lock-ssh`, SSH takes keys only and root can't log in. Root's password still works on Hostinger's browser console, for emergencies.
- **Network:** ufw allows only SSH (rate-limited), 80 and 443. fail2ban watches SSH, every site's Nginx rate limits, and repeat offenders.
- **Docker:** published ports default to 127.0.0.1, so a port written without an address can't reach the internet (Docker's ports bypass ufw). Logs are capped and containers keep running through a Docker restart.
- **Docker cleanup:** Hostinger's daily `docker image prune -af` is switched off, because it would delete the images rollback needs. A weekly clean-up removes only untagged images.
- **Nginx and certbot:** a catch-all site that answers certificate challenges for any domain and refuses everything else, the certbot webroot `/var/www/letsencrypt`, and a reload after each renewal.
- **System:** 4 GB swap, time zone Asia/Kolkata (every project's cron times are IST), automatic security updates without automatic reboots, the journal capped at 1 GB.
- **Shared rules:** `/srv/README.md`, with the rules and port and night-time ranges for each project.

### 1. DNS

In Hostinger → Domains → `jagoronapp.in` → DNS, replace the parking records (`@` and `www`) and add the rest, so there are five **A** records (if the landing page is on Cloudflare Pages, follow [apps/web/README.md](../apps/web/README.md) for `@` and `www` instead) → the VPS IP: `@`, `www`, `api`, `admin`, `creators`. No AAAA records.

Cloudflare in front is optional and can come later: move the nameservers there, keep the same records **proxied**, and set SSL/TLS to **Full (strict)**. The Nginx files already restore the real visitor IP from Cloudflare.

### 2. Deploy key for GitHub Actions

On your machine:

```bash
ssh-keygen -t ed25519 -N "" -C examprep-ci -f examprep_ci
```

```bash
ssh-keyscan -t ed25519 <vps-ip>
```

The `ssh-keyscan` line is the value for `VPS_KNOWN_HOSTS`.

### 3. Server (as your admin user, from a checkout of this repo copied to the server)

```bash
sudo bash deploy/server/setup-project.sh "$(cat examprep_ci.pub)"
```

This creates:

- the `examprep_deploy` user (docker group, key login only)
- `/srv/examprep` and `/srv/examprep_qa`
- the nightly cron (maintenance 04:05/04:35, backups 04:15/04:45, inside examprep's night slot)
- log rotation

### 4. Secrets on the server

For each directory, as `examprep_deploy`:

```bash
cp deploy/env.production.example /srv/examprep/.env && chmod 600 /srv/examprep/.env
```

1. Fill in every `CHANGE_ME` with `openssl rand -hex 32`. Use the same Postgres password in `POSTGRES_PASSWORD`, `DATABASE_URL` and `DIRECT_DATABASE_URL`, and the same Redis password in `REDIS_PASSWORD` and `REDIS_URL`.
2. Set the URLs, `SEED_ADMIN_EMAIL` and a real `SEED_ADMIN_PASSWORD`.
3. For qa: `INSTANCE=qa`, ports `3032`/`3033`/`3034`/`3036`, `POSTGRES_DB=examprep_qa` and the `qa-` URLs.
4. **Content engine:** set `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY` (near-duplicate search) and the R2 settings (`S3_*`, with a bucket for fetched documents).
   - Set `ENGINE_SCHEDULES=true` **on live only**.
   - On qa, leave it `false`: nothing runs or spends on its own, and you can start jobs by hand from the Prefect dashboard.
5. Use different secrets for each instance.
6. Set `RCLONE_REMOTE` (Cloudflare R2): backups kept only on the server die with it.

### 5. TLS and Nginx

Set up each instance's **api** site first; its admin and creator sites use the api site's upstream and rate limits.

```bash
sudo bash deploy/server/setup-site.sh you@example.com qa api qa-api.<domain>
```

```bash
sudo bash deploy/server/setup-site.sh you@example.com qa admin qa-admin.<domain>
```

```bash
sudo bash deploy/server/setup-site.sh you@example.com live api api.<domain>
```

```bash
sudo bash deploy/server/setup-site.sh you@example.com live admin admin.<domain>
```

The landing page (`apps/web`) is made for Cloudflare Pages, which then serves the main domain and forwards `/legal` and `/admin` itself: see [apps/web/README.md](../apps/web/README.md), and skip this command. Until then, the server can answer for the main domain. Its site sends `/admin` to the admin panel, shows the legal pages at `/legal/<id>` (the privacy policy link for Play Console is `https://jagoronapp.in/legal/privacy`), and opens the FAQ at `/`:

```bash
sudo bash deploy/server/setup-site.sh you@example.com live site <domain>
```

The creator portal (onboarding links, creators' dashboard, and the `/c/<CODE>` links creators share) gets its own site, after `CREATOR_PORT`, `CREATOR_URL`, `LINK_BASE_URL` and `CREATOR_DATA_KEY` are in the instance's `.env`:

```bash
sudo bash deploy/server/setup-site.sh you@example.com qa creator qa-creators.<domain>
```

```bash
sudo bash deploy/server/setup-site.sh you@example.com live creator creators.<domain>
```

Pass `-` instead of an email to register with Let's Encrypt without one.

The script:

- installs the Cloudflare real-IP snippet
- gets the certificate
- generates the Nginx files from the templates in `deploy/nginx/`
- reloads Nginx only if `nginx -t` passes (otherwise it removes the new files again, so the other sites keep running)

### 6. GitHub repository settings

**Settings → Secrets and variables → Actions**:

| Secret            | Value                                                                    |
| ----------------- | ------------------------------------------------------------------------ |
| `VPS_HOST`        | the VPS IP                                                               |
| `VPS_SSH_KEY`     | contents of `examprep_ci` (the private half), then delete the local file |
| `VPS_KNOWN_HOSTS` | the `ssh-keyscan` line                                                   |

| Variable         | Value                                               |
| ---------------- | --------------------------------------------------- |
| `QA_API_URL`     | `https://qa-api.<domain>`                           |
| `LIVE_API_URL`   | `https://api.jagoronapp.in`                         |
| `DEPLOY_ENABLED` | `true`: switches on automatic qa deploys from `dev` |

Optional: `VPS_USER` (default `examprep_deploy`), `VPS_SSH_PORT` (default 22).

### 7. First release

Push to `dev`: qa deploys and seeds itself. Then merge `dev` into `main` and run Deploy for production. Sign in at `https://admin.<domain>` with `SEED_ADMIN_EMAIL` and change the password.

### 8. Google Play billing (when the Play account exists)

Until these are set, the app shows the plans but no buy button, and the API answers purchases with 503.

1. **Products in Play Console:** create each subscription (with its base plans and any offers) and each one-time exam pass. Then add them in the admin's _Plans_ page with the same ids, and switch them on.
2. **Service account for the API:** in Google Cloud, create a service account with a JSON key and enable the _Google Play Android Developer API_. In Play Console → _Users and permissions_, invite its email with _View financial data_ and _Manage orders and subscriptions_. Put the key in `.env` as `PLAY_SERVICE_ACCOUNT_JSON` (`base64 -w0 key.json`), and the package name as `PLAY_PACKAGE_NAME`.
3. **Real-time developer notifications:**
   - Create a Pub/Sub topic and grant `google-play-developer-notifications@system.gserviceaccount.com` _Pub/Sub Publisher_ on it.
   - Add a **push** subscription to `https://api.<domain>/billing/play/rtdn` with authentication on, signed as a service account of yours, with that URL as the audience.
   - Set `PLAY_RTDN_AUDIENCE` (the URL) and `PLAY_RTDN_SERVICE_ACCOUNT` (that account's email), then enter the topic in Play Console → _Monetization setup_ and send a test notification.
4. Redeploy. The worker starts its daily 04:10 IST reconcile once the Play settings are present.

### 9. App updates without a new APK

Changes to screens, text and pictures reach installed apps from our own API (`/updates`), free and without a third party. Set up once per instance (`preview` = tester APKs on qa, `production` = Play installs on live):

1. **Signing key**, on your own computer. It commits nothing: it writes the certificate to `apps/mobile/certs/`, and sends the private key to GitHub as `OTA_PREVIEW_PRIVATE_KEY` (or `OTA_PRODUCTION_PRIVATE_KEY`). Commit the certificate, and back up `~/.jagoron-ota` offline. The key never goes on the server.

   ```bash
   apps/mobile/scripts/ota-keys.sh preview
   ```

2. **Publish token**: run `openssl rand -hex 32`, and put the same value in the instance's `.env` as `OTA_PUBLISH_TOKEN` and in GitHub as the secret `OTA_PREVIEW_PUBLISH_TOKEN` (or `OTA_PRODUCTION_PUBLISH_TOKEN`).
3. **Nginx**: run `setup-site.sh` again for the instance's **api** site (step 5), so whole files may be uploaded to `/updates/publish/`.
4. **Deploy** the API, then **build a new APK** (Android APK workflow; for Play, the release workflow). Apps built before this can't receive updates.
5. For testers, set the GitHub variable `OTA_PREVIEW_ENABLED` to `true`: every push to `dev` then updates their apps after qa is deployed.

**Sending an update to students:** deploy the API to production first, run the _App update_ workflow from `main` (channel: production), then in the admin panel open _App updates_ and send it to 10%, 50% and everyone. Phones download it when the app opens and use it the next time it opens.

**Taking it back:** _Roll back_ returns every phone to the update before it. _Back to the installed app_ is the last resort. A phone where an update crashes at start goes back by itself.

**When a new APK or Play release is needed:** a new or updated native module, a permission, the icon or splash screen, or a new Expo version. The workflow notices and refuses to publish.

## Everyday operations

All on the server as `examprep_deploy`, inside the instance's directory:

| Task                      | Command                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Logs                      | `docker compose logs -f --tail 200 api-a api-b admin engine browser`                                                                             |
| Nginx logs                | `/var/log/nginx/<domain>.{access,error}.log`                                                                                                     |
| What's running            | `cat .release`, `tail releases.log`, `docker compose ps`                                                                                         |
| Backup now                | `scripts/backup.sh manual`                                                                                                                       |
| Restore                   | `scripts/restore.sh backups/db-….dump`                                                                                                           |
| Partitions / housekeeping | `scripts/maintenance.sh` (also nightly)                                                                                                          |
| Prefect dashboard         | From your machine: `ssh -L 3026:127.0.0.1:3026 <you>@<vps>`, then open http://localhost:3026 (qa: 3036). Start a job by hand from _Deployments_. |

Backups cover the application database. The `prefect` database holds only Prefect's own run state; the engine's run history and costs are in the application database (`pipeline_runs`, `llm_usage`), which the admin's _Engine runs_ page shows.

## Security notes

- **Only Nginx is reachable from the internet.**
  - The API, admin and Prefect listen on loopback only.
  - Postgres, PgBouncer and Redis are on an internal network with no published ports (published ports would bypass ufw).
  - The Prefect dashboard is reachable only through an SSH tunnel.
- **Containers are locked down:** the API, admin and engine run as non-root users with read-only filesystems, no capabilities and `no-new-privileges`. Security headers come from the apps.
- **Credentials:**
  - Each container gets only its own variables.
  - Redis requires a password.
  - Postgres uses SCRAM authentication.
  - No long-lived registry credentials on the server: each deploy uses the workflow's short-lived token, and the SSH host key is pinned.
- **Rate limits:**
  - Nginx rate-limits auth POSTs per real client IP (restored from Cloudflare), on both the api and admin domains, and fail2ban bans repeat offenders.
  - The API's own rate limits are shared across both replicas through Redis.
- **The engine fetches only public web addresses** and re-checks every redirect, so crawled links can never reach internal services. Pages rendered in the browser go through the same check for every request they make (the engine follows redirects itself, hop by hop), and the browser container has no network route to the data services anyway.
- **The deploy user is effectively root:** `examprep_deploy` is in the `docker` group, so keep its key only in GitHub secrets and rotate it if it's ever exposed.

## Not yet in this stack

These come with their phases:

- WAL-G continuous archiving (point-in-time recovery)
- the public website
- OpenTelemetry export

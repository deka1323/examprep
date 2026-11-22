# Deploying examprep

Stage 1 hosting: the shared navyasys VPS (2 vCPU, 7.7 GB RAM), next to Kalpana MIS and Navyasis MIS. This setup follows Kalpana's deploy design (host Nginx, one deploy user per project, images tagged with the commit SHA, automatic rollback) and never touches the other projects.

| Instance          | Branch | Server directory   | Loopback ports (API a / b) |
| ----------------- | ------ | ------------------ | -------------------------- |
| Production (live) | `main` | `/srv/examprep`    | 3023 / 3024                |
| Staging (qa)      | `dev`  | `/srv/examprep_qa` | 3033 / 3034                |

Reserved for later services: 3021 web, 3022 admin, 3025 realtime (qa: 3031, 3032, 3035).

Ports already used on the server: Navyasis 3001/3002, Kalpana 3011/3012.

## How it fits together

```
Internet ──▶ Cloudflare (proxied) ──443──▶ Nginx (host, shared, Let's Encrypt)
                                             │ api.<domain>    → 127.0.0.1:3023 + 3024
                                             │ qa-api.<domain> → 127.0.0.1:3033 + 3034
                                             ▼
        docker compose project "examprep" (/srv/examprep), "examprep_qa" alike
          api-a, api-b  Hono API, 2 replicas, non-root, read-only filesystem, loopback only
          pgbouncer     connection pooler (transaction mode)
          postgres      Postgres 17 + pgvector, internal network only (no port, no internet)
          redis         sessions, rate limits, queues; password; internal network only
          migrate       one-off: prisma migrate deploy (connects to Postgres directly)
```

Every container has CPU and memory limits (see `docker-compose.prod.yml`), so this stack can never starve the other projects.

## Release flow

```
feature/* ──PR──▶ dev ──push──▶ CI → images → deploy to qa (automatic, once DEPLOY_ENABLED=true)
                   │
                   └──PR──▶ main ──push──▶ CI → images (sha-tagged)
                                    Actions → Deploy → production (manual click)
```

**CI** (every PR, and again before every release) runs:

- format, lint, typecheck, unit tests
- migrations on an empty database, the drift check, the production seed, integration tests (real Postgres + Redis), build, shellcheck, the compose-file check
- **an end-to-end run of `deploy.sh` on a Linux runner:**
  1. first deploy
  2. a second release while polling that at least one replica always answers (no downtime)
  3. rollback
  4. backup and maintenance

**Every deploy** (`scripts/deploy.sh`):

1. Pull the images with the job's short-lived token.
2. Start the data services.
3. Back up the database (except on the first deploy).
4. Run migrations.
5. Run the seed on the first deploy.
6. Restart `api-a`, then `api-b`, each passing `/ready` before the next.
7. If anything fails, put the previous release back automatically.

**Rollback:** run Deploy again with an older SHA, or on the server run `/srv/examprep/scripts/rollback.sh [sha]`. Migrations are not reverted, so write them backward-compatible: add first, and drop or rename in a later release.

## One-time setup

**Prerequisites:**

- **Swap:** the server should have a 2–4 GB swap file as a safety buffer. It's a shared-server decision, so check with whoever administers Kalpana and Navyasis.
- **Domain:** decided later. qa can use temporary subdomains until then.

### 1. DNS (Cloudflare)

Create A records for `api` and `qa-api` (on the chosen domain) → the VPS IP, **proxied** (orange cloud). Set SSL/TLS mode to **Full (strict)**.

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
- the nightly cron (maintenance 04:05/04:35, backups 04:15/04:45, after Navyasis 02:30 and Kalpana 03:15/03:45)
- log rotation

### 4. Secrets on the server

For each directory, as `examprep_deploy`:

```bash
cp deploy/env.production.example /srv/examprep/.env && chmod 600 /srv/examprep/.env
```

1. Fill in every `CHANGE_ME` with `openssl rand -hex 32`. Use the same Postgres password in `POSTGRES_PASSWORD`, `DATABASE_URL` and `DIRECT_DATABASE_URL`, and the same Redis password in `REDIS_PASSWORD` and `REDIS_URL`.
2. Set the URLs, `SEED_ADMIN_EMAIL` and a real `SEED_ADMIN_PASSWORD`.
3. For qa: `INSTANCE=qa`, ports `3033`/`3034`, `POSTGRES_DB=examprep_qa` and the `qa-` URLs.
4. Use different secrets for each instance.
5. Set `RCLONE_REMOTE` (Cloudflare R2): backups kept only on the server die with it.

### 5. TLS and Nginx

```bash
sudo bash deploy/server/setup-site.sh you@example.com qa qa-api.<domain>
```

```bash
sudo bash deploy/server/setup-site.sh you@example.com live api.<domain>
```

The script:

- installs the Cloudflare real-IP snippet
- gets the certificate
- generates both Nginx files from the templates in `deploy/nginx/`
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
| `LIVE_API_URL`   | `https://api.<domain>`                              |
| `DEPLOY_ENABLED` | `true`: switches on automatic qa deploys from `dev` |

Optional: `VPS_USER` (default `examprep_deploy`), `VPS_SSH_PORT` (default 22).

### 7. First release

Push to `dev`: qa deploys and seeds itself. Then merge `dev` into `main` and run Deploy for production. Sign in with `SEED_ADMIN_EMAIL` and change the password.

## Everyday operations

All on the server as `examprep_deploy`, inside the instance's directory:

| Task                      | Command                                                  |
| ------------------------- | -------------------------------------------------------- |
| Logs                      | `docker compose logs -f --tail 200 api-a api-b`          |
| Nginx logs                | `/var/log/nginx/<domain>.{access,error}.log`             |
| What's running            | `cat .release`, `tail releases.log`, `docker compose ps` |
| Backup now                | `scripts/backup.sh manual`                               |
| Restore                   | `scripts/restore.sh backups/db-….dump`                   |
| Partitions / housekeeping | `scripts/maintenance.sh` (also nightly)                  |

## Security notes

- **Only Nginx is reachable from the internet.**
  - The API listens on loopback only.
  - Postgres, PgBouncer and Redis are on an internal network with no published ports (published ports would bypass ufw).
- **Containers are locked down:** the API runs as a non-root user with a read-only filesystem, no capabilities and `no-new-privileges`.
- **Credentials:**
  - Redis requires a password.
  - Postgres uses SCRAM authentication.
  - No long-lived registry credentials on the server: each deploy uses the workflow's short-lived token, and the SSH host key is pinned.
- **Rate limits:**
  - Nginx rate-limits auth POSTs per real client IP (restored from Cloudflare), and fail2ban bans repeat offenders.
  - The API's own rate limits are shared across both replicas through Redis.
- **The deploy user is effectively root:** `examprep_deploy` is in the `docker` group, so keep its key only in GitHub secrets and rotate it if it's ever exposed.

## Not yet in this stack

These come with their phases:

- WAL-G continuous archiving (point-in-time recovery)
- the admin and web apps
- realtime
- workers
- the content engine
- OpenTelemetry export

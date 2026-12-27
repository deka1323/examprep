# Landing page (jagoronapp.in)

One static page in English, with a few lines in Assamese (name, tagline, exam groups, quote). No framework and no JavaScript in the browser; the whole page is under 300 KB.

- **Words:** `src/content.ts`; the fields named `as` are the Assamese lines
- **Layout and look:** `src/page.ts`, `src/style.css`
- **Play Store link:** set `PLAY_URL` in `src/config.ts` on release day. Every download button changes from "Coming soon" to the link.

```bash
pnpm --filter @examprep/web dev
```

This previews the site on http://localhost:3002. `build` writes it to `dist/`.

## Hosting on Cloudflare (free)

Cloudflare serves only `jagoronapp.in` and `www`. The API, admin panel and creator portal stay on the VPS. `wrangler.jsonc` in the repository root tells Cloudflare to publish `apps/web/dist`.

In this order, only the main domain changes; the VPS addresses stay up.

1. **Project.** Workers & Pages → `examprep` (connected to this repository, production branch `main`) → Settings → Build:
   - Build command: `node apps/web/scripts/build.ts`
   - Deploy command: `npx wrangler deploy`
   - Root directory: `/`
   - Build variable: `SKIP_DEPENDENCY_INSTALL` = `1`
   - Build watch paths, include: `apps/web/*`, `wrangler.jsonc` (so other changes don't rebuild the page)

   Check the `*.workers.dev` address it gives you.

2. **Move the DNS.** In Cloudflare, add the domain `jagoronapp.in` (Free plan). Before going on, check that every record was copied: `@`, `www`, `api`, `admin`, `creators` → the VPS, all set to **DNS only**, plus the MX and TXT records. Then, in Hostinger → Domains → `jagoronapp.in` → Nameservers, enter the two Cloudflare gives you and wait for Cloudflare to show the domain as **Active**.
3. **Connect the domain.** In Cloudflare's DNS, delete only the `@` A record and the `www` record (a custom domain can't be added over an existing CNAME). Straight after, in the `examprep` project → Domains, add `jagoronapp.in`, then `www.jagoronapp.in`. Leave `api`, `admin` and `creators` alone.
4. **One address.** Rules → Redirect Rules: send `www.jagoronapp.in` to `https://jagoronapp.in` (the "Redirect from WWW to root" template).

To undo step 3, remove the two custom domains and add `@` and `www` A records with the VPS IP again.

`/legal/*` is forwarded to `api.jagoronapp.in` and `/admin` to `admin.jagoronapp.in` (the build writes `_redirects`). The privacy policy link for Play Console stays `https://jagoronapp.in/legal/privacy`.

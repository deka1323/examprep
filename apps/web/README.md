# Landing page (jagoronapp.in)

One static page in English, with a few lines in Assamese (name, tagline, exam groups, quote). No framework and no JavaScript in the browser; the whole page is under 300 KB.

- **Words:** `src/content.ts`; the fields named `as` are the Assamese lines
- **Layout and look:** `src/page.ts`, `src/style.css`
- **Play Store link:** set `PLAY_URL` in `src/config.ts` on release day. Every download button changes from "Coming soon" to the link.

```bash
pnpm --filter @examprep/web dev
```

This previews the site on http://localhost:3002. `build` writes it to `dist/`.

## Hosting on Cloudflare Pages (free)

In this order, nothing goes offline.

1. **Create the site.** Cloudflare → Workers & Pages → Create application → continue to **Pages** (link at the bottom) → Import an existing Git repository → this repository:
   - Production branch: `main`
   - Framework preset: None
   - Build command: `node apps/web/scripts/build.ts`
   - Build output directory: `apps/web/dist`
   - Environment variables: `NODE_VERSION` = `24`, `SKIP_DEPENDENCY_INSTALL` = `1`

   Check the `*.pages.dev` address it gives you.

2. **Move the DNS.** In Cloudflare, add the domain `jagoronapp.in` (Free plan). Before going on, check that every record was copied: `@`, `www`, `api`, `admin`, `creators` → the VPS IP, all set to **DNS only**, plus the MX and TXT records. Then, in Hostinger → Domains → `jagoronapp.in` → Nameservers, enter the two Cloudflare gives you and wait for Cloudflare to show the domain as **Active**.
3. **Connect the domain.** In the Pages project → Custom domains, add `jagoronapp.in`, then `www.jagoronapp.in`. Let Cloudflare replace the `@` and `www` records. Leave `api`, `admin` and `creators` alone.
4. **One address.** Rules → Redirect Rules: send `www.jagoronapp.in` to `https://jagoronapp.in` (the "Redirect from WWW to root" template).

To undo steps 3 and 4, remove the custom domains and point `@` and `www` back to the VPS IP.

`/legal/*` is forwarded to `api.jagoronapp.in` and `/admin` to `admin.jagoronapp.in` (the build writes `_redirects`). The privacy policy link for Play Console stays `https://jagoronapp.in/legal/privacy`.

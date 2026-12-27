# Landing page (jagoronapp.in)

One static page in English, with a few lines in Assamese (name, tagline, exam groups, quote). No framework and no JavaScript in the browser; the whole page is under 300 KB.

- **Words:** `src/content.ts`; the fields named `as` are the Assamese lines
- **Layout and look:** `src/page.ts`, `src/style.css`
- **Play Store link:** set `PLAY_URL` in `src/config.ts` on release day. Every download button changes from "Coming soon" to the link.

```bash
pnpm --filter @examprep/web dev
```

This previews the site on http://localhost:3002. `build` writes it to `dist/`.

## Hosting

The page is served by Nginx on the VPS, from `/var/www/examprep_live/current`. The API, admin panel and creator portal are separate sites and are not touched.

- **Publishing:** merging a change in `apps/web` into `main` runs the **Website** workflow (`.github/workflows/website.yml`), which builds the page, uploads it and checks that the live page is the new one. It can also be run by hand from GitHub → Actions.
- **Going back:** run the workflow by hand with an older commit's SHA. The server keeps the last three uploads.
- **Server setup (once):** `setup-site.sh … live site jagoronapp.in`, see [deploy/README.md](../../deploy/README.md), step 5. It also sends `/admin` to the admin panel and `/legal` to the API.

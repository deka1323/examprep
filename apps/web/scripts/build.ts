// Builds the site into dist/: one HTML page with its CSS inside, and assets whose names change
// with their contents so they can be cached for a year. No dependencies: it runs on Node alone.
//   node scripts/build.ts            build
//   node scripts/build.ts --serve    build, then preview on http://localhost:3002
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";

import { ADMOB_PUBLISHER_ID, API_URL, SITE_URL } from "../src/config.ts";
import { renderPage } from "../src/page.ts";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "assets"), { recursive: true });

const urls = new Map<string, string>();
for (const dir of ["img", "fonts"]) {
  for (const name of await readdir(join(root, "assets", dir))) {
    const data = await readFile(join(root, "assets", dir, name));
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 8);
    const ext = extname(name);
    const out = `/assets/${name.slice(0, -ext.length)}.${hash}${ext}`;
    urls.set(`${dir}/${name}`, out);
    await writeFile(join(dist, out), data);
  }
}
const url = (file: string) => {
  const found = urls.get(file);
  if (!found) throw new Error(`assets/${file} is missing`);
  return found;
};

const css = (await readFile(join(root, "src/style.css"), "utf8"))
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s*\n\s*/g, " ")
  .trim();

// The page carries its own security policy: only this exact CSS, and no scripts at all.
const page = renderPage({ url, css });
const style = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? "";
const styleHash = createHash("sha256").update(style).digest("base64");
const html = page.replace("{{STYLE_HASH}}", styleHash);
await writeFile(join(dist, "index.html"), html);

await writeFile(
  join(dist, "404.html"),
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>404 – Jagoron</title><h1>This page was not found</h1><p><a href="/">Go to Jagoron</a></p></html>\n`,
);
await writeFile(
  join(dist, "robots.txt"),
  `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`,
);
// Tells ad buyers that only our AdMob account may sell ads in the app. AdMob looks for it at the
// root of the developer website named in the Play listing.
await writeFile(
  join(dist, "app-ads.txt"),
  `google.com, ${ADMOB_PUBLISHER_ID}, DIRECT, f08c47fec0942fa0\n`,
);
await writeFile(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE_URL}/</loc></url></urlset>
`,
);
console.log("Built apps/web/dist");

if (process.argv.includes("--serve")) {
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".woff2": "font/woff2",
    ".xml": "application/xml",
    ".txt": "text/plain; charset=utf-8",
  };
  createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path.startsWith("/legal/")) {
      response.writeHead(302, { location: API_URL + path }).end();
      return;
    }
    readFile(join(dist, path.endsWith("/") ? `${path}index.html` : path)).then(
      (data) => {
        const type = types[extname(path)] ?? types[".html"];
        response.writeHead(200, { "content-type": type }).end(data);
      },
      () => response.writeHead(404).end("Not found"),
    );
  }).listen(3002, "127.0.0.1", () => console.log("http://localhost:3002"));
}

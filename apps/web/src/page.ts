// The page template: plain HTML, no JavaScript in the browser.
import { PLAY_URL, SITE_URL } from "./config.ts";
import { content as c } from "./content.ts";

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const esc = (text: string) => text.replace(/[&<>"]/g, (c) => escapes[c] ?? c);

/** A few words of Assamese, marked so browsers and screen readers treat them as such. */
const assamese = (text: string) => `<span lang="as">${esc(text)}</span>`;

export interface PageAssets {
  /** The final (content-hashed) address of a file in assets/. */
  url: (file: string) => string;
  css: string;
}

export function renderPage({ url, css }: PageAssets): string {
  const live = PLAY_URL !== "";

  const storeLabel = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3v12m0 0 5-5m-5 5-5-5M4 20h16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span><small>${esc(live ? c.store.liveSmall : c.store.soonSmall)}</small> <b>${esc(c.store.name)}</b></span>`;
  // Before release the hero button leads to the download section, whose own button is inactive.
  const heroButton = `<a class="store" href="${live ? esc(PLAY_URL) : "#download"}">${storeLabel}</a>`;
  const downloadButton = live
    ? heroButton
    : `<a class="store store-soon" role="link" aria-disabled="true">${storeLabel}</a>`;

  const phone = (screen: string, alt: string, eager = false) =>
    `<div class="phone"><img src="${url(`img/${screen}.webp`)}" width="560" height="1212" alt="${esc(alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}></div>`;

  const cell = (value: string | boolean) =>
    typeof value === "string"
      ? esc(value)
      : value
        ? `<svg class="tick" viewBox="0 0 24 24" width="22" height="22" role="img" aria-label="${esc(c.plans.yes)}"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : `<span class="none">${esc(c.plans.no)}</span>`;

  const fontFace = (name: string, file: string, range: string) =>
    `@font-face{font-family:"${name}";src:url(${url(file)}) format("woff2");font-weight:400 700;font-display:swap;unicode-range:${range}}`;
  const fonts =
    fontFace("Jagoron", "fonts/latin.woff2", "U+0000-00FF,U+2000-200B,U+200E-206F,U+2212") +
    fontFace("Jagoron", "fonts/bengali.woff2", "U+0964-0965,U+0980-09FE,U+200C-200D,U+20B9");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'sha256-{{STYLE_HASH}}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.title)}</title>
<meta name="description" content="${esc(c.description)}">
<link rel="canonical" href="${SITE_URL}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Jagoron">
<meta property="og:title" content="${esc(c.title)}">
<meta property="og:description" content="${esc(c.description)}">
<meta property="og:url" content="${SITE_URL}/">
<meta property="og:image" content="${SITE_URL}${url("img/share.jpg")}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#FFF8EE">
<link rel="icon" type="image/png" href="${url("img/favicon.png")}">
<link rel="apple-touch-icon" href="${url("img/icon-180.png")}">
<link rel="preload" as="font" type="font/woff2" crossorigin href="${url("fonts/latin.woff2")}">
<style>${fonts}${css}</style>
</head>
<body>
<a class="skip" href="#main">${esc(c.skip)}</a>

<header class="top wrap">
  <a class="brand" href="/"><img src="${url("img/emblem-small.webp")}" width="48" height="48" alt="">${assamese(c.brand)}</a>
  <nav>
    <a href="#exams">${esc(c.nav.exams)}</a>
    <a href="#features">${esc(c.nav.features)}</a>
    <a href="#plans">${esc(c.nav.plans)}</a>
    <a href="#faq">${esc(c.nav.faq)}</a>
  </nav>
</header>

<main id="main">
<section class="hero">
  <div class="wrap hero-grid">
    <div class="hero-text">
      <h1>${c.hero.title.map((line) => `<span>${esc(line)}</span>`).join(" ")}</h1>
      <p class="tagline">${assamese(c.hero.as)}</p>
      <p class="lead">${esc(c.hero.body)}</p>
      ${heroButton}
      <p class="small">${esc(c.hero.note)}</p>
    </div>
    <div class="dawn">
      <div class="rays"></div>
      <div class="sun"></div>
      ${phone("home", c.hero.screenAlt, true)}
    </div>
  </div>
</section>
<div class="gamosa" aria-hidden="true"></div>

<section id="exams" class="wrap block">
  <div class="head">
    <h2>${esc(c.exams.title)}</h2>
    <p>${esc(c.exams.body)}</p>
  </div>
  <div class="exams">
    ${c.exams.groups
      .map(
        (group) => `<div class="exam-group">
      <h3>${esc(group.name)}${group.as ? ` ${assamese(group.as)}` : ""}</h3>
      <ul>${group.items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
    </div>`,
      )
      .join("\n    ")}
  </div>
  <p class="small">${esc(c.exams.note)}</p>
</section>

<section id="features" class="tint">
  <div class="wrap block">
    <h2>${esc(c.features.title)}</h2>
    <div class="mains">
      ${c.features.main
        .map(
          (item) => `<article class="main-feature">
        <div class="peek">${phone(item.screen, item.alt)}</div>
        <h3>${esc(item.title)}</h3>
        <p>${esc(item.body)}</p>
      </article>`,
        )
        .join("\n      ")}
    </div>
    <ul class="more">
      ${c.features.more
        .map(
          (item) =>
            `<li><img src="${url(`img/icon-${item.icon}.webp`)}" width="44" height="44" alt="" loading="lazy"><div><h3>${esc(item.title)}</h3><p>${esc(item.body)}</p></div></li>`,
        )
        .join("\n      ")}
    </ul>
  </div>
</section>

<section class="fitness">
  <div class="wrap fitness-grid">
    <div class="fitness-text">
      <h2>${esc(c.fitness.title)}</h2>
      <p class="lead">${esc(c.fitness.body)}</p>
      <ul>${c.fitness.points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul>
    </div>
    <div class="peek">${phone("fitness", c.fitness.alt)}</div>
  </div>
</section>

<section class="wrap block why">
  <img src="${url("img/students.webp")}" width="500" height="500" alt="${esc(c.why.alt)}" loading="lazy" decoding="async">
  <div>
    <h2>${assamese(c.why.as)}</h2>
    <p class="quote">${esc(c.why.quote)}</p>
    <p class="lead">${esc(c.why.body)}</p>
  </div>
</section>

<section id="plans" class="tint">
  <div class="wrap block narrow">
    <div class="head">
      <h2>${esc(c.plans.title)}</h2>
      <p>${esc(c.plans.body)}</p>
    </div>
    <table>
      <thead><tr><th scope="col">${esc(c.plans.feature)}</th><th scope="col">${esc(c.plans.free)}</th><th scope="col">${esc(c.plans.pro)} <b>${esc(c.plans.price)}</b></th></tr></thead>
      <tbody>
        ${c.plans.rows
          .map(
            (row) =>
              `<tr><th scope="row">${esc(row.name)}</th><td>${cell(row.free)}</td><td>${cell(row.pro)}</td></tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>
    <p class="small">${esc(c.plans.note)}</p>
  </div>
</section>

<section id="faq" class="wrap block narrow">
  <h2>${esc(c.faq.title)}</h2>
  ${c.faq.items
    .map((item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`)
    .join("\n  ")}
</section>

<div class="gamosa" aria-hidden="true"></div>
<section id="download" class="download">
  <div class="wrap">
    <img src="${url("img/emblem.webp")}" width="140" height="140" alt="" loading="lazy">
    <h2>${esc(c.download.title)}</h2>
    <p>${esc(live ? c.download.live : c.download.soon)}</p>
    ${downloadButton}
  </div>
</section>
</main>

<footer>
  <div class="wrap">
    <nav>${c.footer.legal.map((l) => `<a href="/legal/${l.id}">${esc(l.label)}</a>`).join("")}</nav>
    <p>${esc(c.footer.disclaimer)}</p>
  </div>
</footer>
</body>
</html>
`;
}

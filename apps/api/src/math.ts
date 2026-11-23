import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/mjs/svg.js";
// The font loads rarer glyph ranges on demand. Those that school and exam maths use are imported
// here so they are bundled into the API (the production image has no node_modules); anything
// else (other scripts, braille…) fails to load and that expression is shown as typed.
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/accents.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/accents-b-i.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/arrows.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/calligraphic.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/double-struck.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/fraktur.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/greek.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/latin.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/latin-b.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/latin-bi.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/latin-i.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/marrows.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/math.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/mshapes.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/PUA.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/script.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/shapes.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/symbols.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/symbols-b-i.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/variants.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import "@mathjax/src/js/input/tex/base/BaseConfiguration.js";
import { mathjax } from "@mathjax/src/js/mathjax.js";
import { SVG } from "@mathjax/src/js/output/svg.js";

/**
 * Maths in question text ($…$ inline, $$…$$ on its own line) is turned into SVG here, once,
 * when a question is approved or edited, and stored with the question. Phones only draw the
 * SVG: no maths engine on a 2 GB device, sharp at any reading size, and it works offline.
 */

export interface RenderedMath {
  svg: string;
  /** Size in ex of the surrounding text (the app converts with its font size). */
  widthEx: number;
  heightEx: number;
  /** Baseline offset for inline maths (negative = below the baseline). */
  verticalAlignEx: number;
}

/** Rendered maths for one text, keyed by `mathKey`. */
export type RenderedMathMap = Record<string, RenderedMath>;

export const mathKey = (tex: string, display: boolean) => `${display ? "D" : "I"}:${tex}`;

const MAX_EXPRESSIONS = 60;
const MATH = /\$\$([^$]+?)\$\$|\$([^$\n]+?)\$/g;

/** Every maths expression in a text, in order, without duplicates. */
export function mathIn(text: string): Array<{ tex: string; display: boolean }> {
  const seen = new Set<string>();
  const found: Array<{ tex: string; display: boolean }> = [];
  for (const match of text.matchAll(MATH)) {
    const display = match[1] !== undefined;
    const tex = (match[1] ?? match[2] ?? "").trim();
    if (!tex || seen.has(mathKey(tex, display))) continue;
    seen.add(mathKey(tex, display));
    found.push({ tex, display });
  }
  return found.slice(0, MAX_EXPRESSIONS);
}

const BUNDLED_FONT_PARTS = new Set([
  "accents",
  "accents-b-i",
  "arrows",
  "calligraphic",
  "double-struck",
  "fraktur",
  "greek",
  "latin",
  "latin-b",
  "latin-bi",
  "latin-i",
  "marrows",
  "math",
  "mshapes",
  "PUA",
  "script",
  "shapes",
  "symbols",
  "symbols-b-i",
  "variants",
]);
// Bundled parts are already registered (imported above): loading them is a no-op. Anything else
// is refused, and the expression that needed it falls back to plain text.
mathjax.asyncLoad = (name: string) => {
  const part = /dynamic\/([^/]+?)(?:\.js)?$/.exec(name)?.[1];
  return part && BUNDLED_FONT_PARTS.has(part)
    ? Promise.resolve({})
    : Promise.reject(new Error(`maths font part not bundled: ${name}`));
};

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const document = mathjax.document("", {
  InputJax: new TeX({ packages: ["base", "ams"] }),
  // fontCache "none": every SVG carries its own glyph paths, so each one stands alone.
  // No inline line breaking: one expression is one SVG.
  OutputJax: new SVG({
    fontData: MathJaxNewcmFont,
    fontCache: "none",
    linebreaks: { inline: false },
  }),
});

const ex = (value: string | null | undefined) => Number.parseFloat(value ?? "0") || 0;

/** One expression to SVG; null when the TeX has an error (the text is then shown as typed). */
export async function renderMath(tex: string, display: boolean): Promise<RenderedMath | null> {
  let container: unknown;
  try {
    container = await document.convertPromise(tex, { display });
  } catch {
    return null; // a glyph outside the bundled font parts
  }
  const svg = adaptor.firstChild(
    container as Parameters<typeof adaptor.firstChild>[0],
  ) as Parameters<typeof adaptor.outerHTML>[0];
  const markup = adaptor.outerHTML(svg);
  if (markup.includes("data-mjx-error") || markup.includes('data-mml-node="merror"')) return null;
  const style = adaptor.getAttribute(svg, "style") ?? "";
  return {
    // Source annotations are only useful in browsers; dropping them halves the size.
    svg: markup.replace(/ data-(?:latex|mml-node|c|semantic-[a-z-]+)="[^"]*"/g, ""),
    widthEx: ex(adaptor.getAttribute(svg, "width")),
    heightEx: ex(adaptor.getAttribute(svg, "height")),
    verticalAlignEx: ex(/vertical-align:\s*(-?[\d.]+)ex/.exec(style)?.[1]),
  };
}

/** Renders every expression in the given texts (stem, options, explanation, rationales). */
export async function renderTexts(
  texts: Array<string | null | undefined>,
): Promise<RenderedMathMap | null> {
  const expressions = mathIn(texts.filter(Boolean).join("\n"));
  if (expressions.length === 0) return null;
  const map: RenderedMathMap = {};
  for (const { tex, display } of expressions) {
    const rendered = await renderMath(tex, display);
    if (rendered) map[mathKey(tex, display)] = rendered;
  }
  // Empty when every expression had an error: "checked, show as typed" (null = no maths).
  return map;
}

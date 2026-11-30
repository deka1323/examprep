import { describe, expect, it } from "vitest";

import {
  categories,
  categoryFor,
  categoryNames,
  colors,
  contrastRatio,
  gradients,
  onHero,
  readingScale,
  themeNames,
  type ThemeColors,
} from "./index.ts";

type Key = keyof ThemeColors;

/** Text-on-background pairs the apps actually use, and the minimum ratio each needs. */
const pairs: Array<[foreground: Key, background: Key, minimum: number]> = [
  ["text", "background", 7],
  ["text", "surface", 7],
  ["text", "surfaceMuted", 4.5],
  ["textMuted", "background", 4.5],
  ["textMuted", "surface", 4.5],
  ["accent", "surface", 4.5],
  ["accent", "background", 4.5],
  ["onAccent", "accent", 4.5],
  ["correct", "correctSurface", 4.5],
  ["wrong", "wrongSurface", 4.5],
  ["caution", "cautionSurface", 4.5],
  ["correct", "surface", 4.5],
  ["wrong", "surface", 4.5],
  ["onAccentSoft", "accentSoft", 4.5],
  ["onHighlight", "highlight", 4.5],
  ["onHighlightSoft", "highlightSoft", 4.5],
  // Non-text UI (focus indicators) needs 3:1.
  ["focusRing", "background", 3],
  ["focusRing", "surface", 3],
];

describe("contrastRatio", () => {
  it("matches known values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
  });
});

describe.each(themeNames)("%s theme", (theme) => {
  it.each(pairs)("%s on %s meets %d:1", (foreground, background, minimum) => {
    const ratio = contrastRatio(colors[theme][foreground], colors[theme][background]);
    expect(
      ratio,
      `${theme}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(minimum);
  });
});

describe.each(themeNames)("%s gradients and categories", (theme) => {
  it("keeps hero text at 4.5:1 on both gradient stops", () => {
    for (const stop of [...gradients[theme].hero, ...gradients[theme].fit]) {
      expect(contrastRatio(onHero[theme], stop), `${theme} hero ${stop}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });
  it.each(categoryNames)("%s category text meets 4.5:1 on its tint", (name) => {
    const { soft, onSoft } = categories[theme][name];
    expect(contrastRatio(onSoft, soft), `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("categoryFor", () => {
  it("is stable and covers the palette", () => {
    expect(categoryFor("Reasoning")).toBe(categoryFor("Reasoning"));
    const seen = new Set(
      [
        "GK",
        "Maths",
        "Reasoning",
        "English",
        "Assamese",
        "Science",
        "History",
        "Polity",
        "Geography",
        "Current affairs",
      ].map(categoryFor),
    );
    expect(seen.size).toBeGreaterThan(3);
  });
});

describe("readingScale", () => {
  it("matches the database CHECK constraint (0.8–2.0)", () => {
    expect(readingScale.min).toBe(0.8);
    expect(readingScale.max).toBe(2.0);
  });
});

describe("themeCss", () => {
  it("emits every colour token for every theme", async () => {
    const { themeCss } = await import("./css.ts");
    const css = themeCss();
    expect(css).toContain("--ep-on-accent: #FFFFFF;");
    expect(css).toContain('[data-theme="sepia"]');
    expect(css.match(/--ep-text-muted:/g)).toHaveLength(5);
  });
});

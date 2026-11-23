import { describe, expect, it } from "vitest";

import { mathIn, mathKey, renderMath, renderTexts } from "./math.ts";

describe("maths in question text", () => {
  it("finds inline and display maths, once each", () => {
    expect(
      mathIn("Find $x^2$ when $x=3$, then $$\\frac{a}{b}$$ and $x^2$ again. Costs ₹5 or $5"),
    ).toEqual([
      { tex: "x^2", display: false },
      { tex: "x=3", display: false },
      { tex: "\\frac{a}{b}", display: true },
    ]);
  });

  it("renders one self-contained SVG per expression, sized in ex", async () => {
    const math = await renderMath("x^2 + \\sqrt{16} = 25", false);
    expect(math).not.toBeNull();
    expect(math!.svg.startsWith("<svg")).toBe(true);
    expect(math!.svg).toContain("currentColor"); // follows the theme's text colour
    expect(math!.svg).not.toContain("data-latex");
    expect(math!.svg).not.toContain("<use"); // no shared glyph cache
    expect(math!.widthEx).toBeGreaterThan(10);
    expect(math!.verticalAlignEx).toBeLessThanOrEqual(0);
  });

  it("draws the symbols exam maths uses, from the bundled font parts", async () => {
    for (const tex of [
      "\\mathbb{R}",
      "\\alpha + \\beta = \\gamma",
      "\\overrightarrow{AB} \\parallel \\overline{CD}",
      "\\angle ABC = 90^\\circ",
      "\\mathcal{L}",
    ]) {
      expect(await renderMath(tex, false), tex).not.toBeNull();
    }
  });

  it("skips broken TeX so the text shows as typed", async () => {
    expect(await renderMath("\\frac{1}{", false)).toBeNull();
    const map = await renderTexts(["$\\frac{1}{$ and $2^3$", null]);
    expect(Object.keys(map!)).toEqual([mathKey("2^3", false)]);
    expect(await renderTexts(["no maths here"])).toBeNull();
    expect(await renderTexts(["only $\\frac{1}{$ broken"])).toEqual({});
  });
});

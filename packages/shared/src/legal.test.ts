import { describe, expect, it } from "vitest";

import { CREATOR_TERMS } from "./creator-terms.ts";
import { LEGAL_DOCS, legalHtml, OPERATOR } from "./legal.ts";

describe("legal pages", () => {
  it("have no placeholders left", () => {
    const text = JSON.stringify([OPERATOR, LEGAL_DOCS, CREATOR_TERMS]);
    expect(text).not.toMatch(/\[[A-Z][^\]]*\]|\[support@|undefined/);
  });

  it("name who runs the app and how to reach them", () => {
    for (const id of ["terms", "privacy", "contact"] as const) {
      const html = legalHtml(LEGAL_DOCS[id]);
      expect(html).toContain(OPERATOR.name);
      expect(html).toContain(OPERATOR.city);
      expect(html).toContain(OPERATOR.email);
    }
  });
});

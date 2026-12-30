import { describe, expect, it } from "vitest";

import { CREATOR_TERMS } from "./creator-terms.ts";
import { LEGAL_DOCS, legalHtml, OPERATOR } from "./legal.ts";

describe("legal pages", () => {
  it("have no placeholders left", () => {
    const text = JSON.stringify([OPERATOR, LEGAL_DOCS, CREATOR_TERMS]);
    expect(text).not.toMatch(/\[[A-Z][^\]]*\]|\[support@|undefined/);
  });

  it("explain account deletion without the app, as Google Play requires", () => {
    const html = legalHtml(LEGAL_DOCS["delete-account"]);
    expect(html).toContain("<h1>Delete your account</h1>");
    expect(html).toContain(OPERATOR.app);
    expect(html).toContain(`href="mailto:${OPERATOR.email}"`);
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

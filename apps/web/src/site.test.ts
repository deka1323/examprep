import assert from "node:assert/strict";
import { test } from "node:test";

import { content } from "./content.ts";
import { renderPage } from "./page.ts";

test("Assamese text uses the Assamese ৰ, never the Bengali র", () => {
  assert.doesNotMatch(JSON.stringify(content), /\u09b0/);
});

test("links inside the page lead to a section that exists", () => {
  const html = renderPage({ url: (file) => `/${file}`, css: "" });
  const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  assert.ok(anchors.length >= 5);
  for (const id of anchors) assert.ok(html.includes(`id="${id}"`), `#${id}`);
});

test("all 13 exams are listed", () => {
  assert.equal(new Set(content.exams.groups.flatMap((group) => group.items)).size, 13);
});

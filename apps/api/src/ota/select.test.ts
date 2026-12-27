import { describe, expect, it } from "vitest";

import { liveForEveryone, offerFor, rolloutBucket, type UpdateRow } from "./select.ts";

const row = (id: string, over: Partial<UpdateRow> = {}): UpdateRow => ({
  id,
  status: "ACTIVE",
  rolloutPct: 100,
  manifest: `manifest ${id}`,
  signature: "s",
  undoId: `undo-${id}`,
  undoManifest: `undo of ${id}`,
  undoSignature: "u",
  embeddedDirective: `embedded ${id}`,
  embeddedSignature: "e",
  ...over,
});
const phone = (clientId: string | null = "phone", failed: string[] = []) => ({ clientId, failed });
const body = (updates: UpdateRow[], who = phone()) => offerFor(updates, who)?.body ?? null;

describe("which update a phone gets", () => {
  it("is the newest one that is out for everyone", () => {
    expect(body([])).toBeNull();
    expect(body([row("b"), row("a")])).toBe("manifest b");
    expect(body([row("b", { rolloutPct: 0 }), row("a")])).toBe("manifest a");
    expect(body([row("a", { rolloutPct: 0 })])).toBeNull();
  });

  it("reaches about the chosen share, and keeps the same phones as it grows", () => {
    const phones = Array.from({ length: 2000 }, (_, i) => `phone-${i}`);
    const inside = (pct: number) =>
      new Set(
        phones.filter(
          (id) => body([row("b", { rolloutPct: pct }), row("a")], phone(id)) === "manifest b",
        ),
      );
    const [ten, half] = [inside(10), inside(50)];
    expect(ten.size).toBeGreaterThan(140);
    expect(ten.size).toBeLessThan(260);
    expect(half.size).toBeGreaterThan(900);
    expect([...ten].every((id) => half.has(id))).toBe(true);
    // An unknown phone waits for 100%.
    expect(body([row("b", { rolloutPct: 99 }), row("a")], phone(null))).toBe("manifest a");
    expect(rolloutBucket("b", "x")).toBe(rolloutBucket("b", "x"));
  });

  it("does not offer an update again to a phone it crashed on", () => {
    expect(body([row("b"), row("a")], phone("phone", ["b"]))).toBe("manifest a");
  });

  it("sends everyone the way back once an update is taken back", () => {
    const back = [row("b", { status: "ROLLED_BACK", rolloutPct: 10 }), row("a")];
    expect(body(back)).toBe("undo of b");
    expect(body(back, phone(null))).toBe("undo of b");
    expect(offerFor([row("b", { status: "EMBEDDED" }), row("a")], phone())).toEqual({
      kind: "directive",
      body: "embedded b",
      signature: "e",
    });
  });

  it("knows what everyone has, for the next update's way back", () => {
    expect(liveForEveryone([])).toBeNull();
    expect(liveForEveryone([row("b", { rolloutPct: 50 }), row("a")])).toBe("manifest a");
    expect(liveForEveryone([row("b", { status: "ROLLED_BACK" }), row("a")])).toBe("undo of b");
    expect(liveForEveryone([row("b", { status: "EMBEDDED" }), row("a")])).toBeNull();
  });
});

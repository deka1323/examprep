import type { Database } from "@examprep/db";
import { Hono, type Context } from "hono";

import type { Redis } from "../redis.ts";
import { COUPON_CODE, normalizeCode } from "./coupons.ts";
import { deviceModel, networkHash, type DataKey } from "./secrets.ts";

/** Most link taps recorded per network per hour (stops floods; real taps are far fewer). */
const TAPS_PER_HOUR = 30;

/** The address the request came from: Nginx sets X-Real-IP to the connecting address. */
export function clientIp(c: Context): string | null {
  return (
    c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null
  );
}

export function playStoreUrl(packageName: string | undefined, referrer?: Record<string, string>) {
  if (!packageName) return "https://play.google.com/store";
  const base = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}`;
  return referrer
    ? `${base}&referrer=${encodeURIComponent(new URLSearchParams(referrer).toString())}`
    : base;
}

/** A creator's shareable link for their code. */
export const creatorLink = (base: string, code: string) =>
  `${base.replace(/\/+$/, "")}/c/${encodeURIComponent(code)}`;

/**
 * /c/<code>: a creator's link. Sends the phone to the app's Play Store page with the code in
 * Play's install referrer, so the app reads it on first open: the student is credited and sees
 * the creator's price without typing anything. The tap is also noted (network hash and phone
 * model only) to credit installs whose referrer Play loses.
 */
export function createLinksRouter(deps: {
  db: Database;
  redis: Redis;
  key: DataKey;
  packageName?: string;
}) {
  const app = new Hono();
  app.get("/:code", async (c) => {
    const code = normalizeCode(c.req.param("code"));
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    const plain = playStoreUrl(deps.packageName);
    if (!COUPON_CODE.test(code)) return c.redirect(plain, 302);
    const creator = await deps.db.creator.findUnique({
      where: { code },
      select: { id: true, status: true },
    });
    if (!creator || creator.status !== "ACTIVE") return c.redirect(plain, 302);

    const network = networkHash(deps.key, clientIp(c));
    if (network) {
      const counter = `link-taps:${network}`;
      const taps = await deps.redis.incr(counter).catch(() => 0);
      if (taps === 1) await deps.redis.expire(counter, 3600).catch(() => undefined);
      if (taps <= TAPS_PER_HOUR)
        await deps.db.linkClick.create({
          data: {
            creatorId: creator.id,
            networkHash: network,
            deviceModel: deviceModel(c.req.header("user-agent")),
          },
        });
    }
    return c.redirect(
      playStoreUrl(deps.packageName, {
        utm_source: "creator",
        utm_medium: "link",
        utm_campaign: code,
        code,
      }),
      302,
    );
  });
  return app;
}

import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import type { Logger } from "./logger.ts";
import type { AppMeta } from "./releases.ts";
import { LEGAL_DOCS, legalHtml, type LegalId } from "@examprep/shared/legal";

/** Everything the HTTP layer needs, injected so tests can supply fakes. */
export interface AppDeps {
  logger: Logger;
  adminUrl: string;
  /** Creator portal origin (absent when the portal isn't set up). */
  creatorUrl?: string;
  /** Development only: the app's web preview, allowed cross-origin to /api/auth and /v1. */
  devAppOrigin?: string[];
  /** Handles /api/auth/* (Better Auth). */
  authHandler: (request: Request) => Promise<Response>;
  /** Liveness of each dependency, for /ready. */
  checks: Record<string, () => Promise<unknown>>;
  /** Lowest Android build still allowed to use /v1 (null = no minimum yet). */
  minSupportedBuild: () => Promise<number | null>;
  /** The newest release and "What's new" notes, for /v1/meta (absent: only the minimum). */
  appMeta?: (build: number | null, since: number | null) => Promise<AppMeta>;
  /** Staff-only admin API, mounted at /admin/v1 (absent in unit tests that don't need it). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own env types
  admin?: Hono<any>;
  /** Creator portal API, mounted at /creator/v1. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own env types
  creator?: Hono<any>;
  /** Public creator links (/c/<code> → Play Store). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own env types
  links?: Hono<any>;
  /** Over-the-air updates of the app (absent in unit tests). */
  ota?: Hono;
  /** Server-to-server billing callbacks (Play notifications), mounted at /billing. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own env types
  billing?: Hono<any>;
  /** The app's API (students), mounted under /v1 behind the minimum-build gate. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own env types
  student?: Hono<any>;
}

type Variables = { requestId: string };

/**
 * Android keeps the cookies our replies set and sends them back, but the app signs in with its
 * bearer token and has no Origin. Better Auth refuses a cookie without an Origin (its protection
 * against other websites), so the app's cookies are dropped. Browsers are still checked: they
 * send an Origin, and another website can't add X-App-Build without passing CORS.
 */
function withoutAppCookies(request: Request): Request {
  const { headers } = request;
  if (!headers.has("cookie") || !headers.has("x-app-build") || headers.has("origin"))
    return request;
  const kept = new Headers(headers);
  kept.delete("cookie");
  return new Request(request, { headers: kept });
}

export function createApp(deps: AppDeps) {
  const app = new Hono<{ Variables: Variables }>();

  app.use(requestId());
  app.use(secureHeaders());
  app.use(async (c, next) => {
    const started = performance.now();
    await next();
    deps.logger.info(
      {
        requestId: c.get("requestId"),
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      },
      "request",
    );
  });

  // Liveness: the process is up. Never touches dependencies, so a slow database can't get the
  // container killed.
  app.get("/health", (c) => c.json({ status: "ok" }));

  // Readiness: safe to receive traffic. Nginx and the deploy script poll this.
  app.get("/ready", async (c) => {
    const results = await Promise.all(
      Object.entries(deps.checks).map(async ([name, check]) => {
        try {
          await check();
          return [name, "ok"] as const;
        } catch (error) {
          deps.logger.error({ err: error, check: name }, "readiness check failed");
          return [name, "fail"] as const;
        }
      }),
    );
    const ready = results.every(([, state]) => state === "ok");
    return c.json(
      { status: ready ? "ok" : "fail", checks: Object.fromEntries(results) },
      ready ? 200 : 503,
    );
  });

  const webOrigins = [deps.adminUrl, ...(deps.creatorUrl ? [deps.creatorUrl] : [])];
  app.use(
    "/api/auth/*",
    cors({
      origin: [...webOrigins, ...(deps.devAppOrigin ?? [])],
      credentials: true,
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "X-App-Build"],
      // The app reads its session token from this header (bearer sessions).
      exposeHeaders: ["set-auth-token"],
      maxAge: 600,
    }),
  );
  app.on(["GET", "POST"], "/api/auth/*", (c) => deps.authHandler(withoutAppCookies(c.req.raw)));

  if (deps.admin) {
    app.use(
      "/admin/v1/*",
      cors({
        origin: deps.adminUrl,
        credentials: true,
        allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowHeaders: ["Content-Type"],
        maxAge: 600,
      }),
    );
    app.route("/admin/v1", deps.admin);
  }

  if (deps.creator && deps.creatorUrl) {
    app.use(
      "/creator/v1/*",
      cors({
        origin: deps.creatorUrl,
        credentials: true,
        allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowHeaders: ["Content-Type"],
        maxAge: 600,
      }),
    );
  }
  if (deps.creator) app.route("/creator/v1", deps.creator);
  if (deps.links) app.route("/c", deps.links);
  if (deps.ota) app.route("/updates", deps.ota);

  if (deps.billing) app.route("/billing", deps.billing);

  // Public legal pages (Play Console needs the privacy policy URL; the app links here too).
  app.get("/legal", (c) => c.redirect("/legal/faq"));
  app.get("/legal/:id", (c) => {
    const id = c.req.param("id");
    const doc = Object.hasOwn(LEGAL_DOCS, id) ? LEGAL_DOCS[id as LegalId] : null;
    if (!doc) return c.json({ error: "NOT_FOUND" }, 404);
    c.header("Cache-Control", "public, max-age=3600");
    return c.html(legalHtml(doc));
  });

  // ---- Versioned API for the app ----------------------------------------------------------
  const v1 = new Hono<{ Variables: Variables }>();
  if (deps.devAppOrigin) {
    v1.use(
      cors({
        origin: deps.devAppOrigin,
        allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowHeaders: ["Content-Type", "Authorization", "X-App-Build"],
        maxAge: 600,
      }),
    );
  }

  // Old Play installs linger for months; when an API change or security fix needs it, we raise
  // the minimum build (app_releases) and the app shows a "please update" screen on 426.
  v1.use(async (c, next) => {
    const header = c.req.header("X-App-Build");
    if (header !== undefined) {
      const build = Number(header);
      const minimum = await deps.minSupportedBuild();
      if (!Number.isInteger(build) || (minimum !== null && build < minimum)) {
        return c.json({ error: "UPGRADE_REQUIRED", minSupportedBuild: minimum }, 426);
      }
    }
    await next();
  });

  // Asked by the app on launch and when it comes back to the foreground. `since` is the build
  // the app last showed "What's new" for; the notes of the builds after it come back.
  v1.get("/meta", async (c) => {
    const header = c.req.header("X-App-Build");
    const build = header === undefined ? null : Number(header);
    const since = Number(c.req.query("since"));
    if (!deps.appMeta) {
      return c.json({
        minSupportedBuild: await deps.minSupportedBuild(),
        latest: null,
        whatsNew: [],
      });
    }
    return c.json(await deps.appMeta(build, Number.isInteger(since) && since > 0 ? since : null));
  });
  if (deps.student) v1.route("/", deps.student);

  app.route("/v1", v1);

  app.notFound((c) => c.json({ error: "NOT_FOUND" }, 404));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    deps.logger.error({ err: error, requestId: c.get("requestId") }, "unhandled error");
    return c.json({ error: "INTERNAL", requestId: c.get("requestId") }, 500);
  });

  return app;
}

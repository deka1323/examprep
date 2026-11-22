import { serve } from "@hono/node-server";

import { readEnv } from "./env.ts";
import { createRuntime } from "./main.ts";

const runtime = createRuntime(readEnv());
const { app, env, logger } = runtime;

const server = serve({ fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" }, (info) => {
  logger.info({ port: info.port }, "api listening");
});

// Graceful shutdown: stop accepting connections, let in-flight requests finish, then close
// the database and Redis. Docker sends SIGTERM and waits stop_grace_period (30 s).
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");
  const force = setTimeout(() => {
    logger.error("shutdown timed out, exiting");
    process.exit(1);
  }, 25_000);
  force.unref();
  server.close(async () => {
    await runtime.close();
    logger.info("shutdown complete");
    process.exit(0);
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => logger.error({ err: reason }, "unhandled rejection"));

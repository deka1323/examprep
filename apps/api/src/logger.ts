import { pino, type Logger } from "pino";

import type { Env } from "./env.ts";

export type { Logger };

export function createLogger(
  env: Pick<Env, "LOG_LEVEL" | "NODE_ENV" | "SERVICE_INSTANCE">,
): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: "api", instance: env.SERVICE_INSTANCE },
    // Never log credentials, tokens or OTPs, even by accident.
    redact: {
      paths: ["req.headers.authorization", "req.headers.cookie", "*.password", "*.token", "*.code"],
      censor: "[redacted]",
    },
    ...(env.NODE_ENV === "development"
      ? { transport: { target: "pino-pretty", options: { singleLine: true } } }
      : {}),
  });
}

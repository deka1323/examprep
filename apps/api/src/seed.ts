// Creates the first staff owner (idempotent). Run on the first deploy of each instance and in CI.
//   SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD (12+ chars), SEED_ADMIN_NAME
import { z } from "zod";

import { readEnv } from "./env.ts";
import { createRuntime } from "./main.ts";
import { ensureOwner } from "./owner.ts";

const seedEnv = z
  .object({
    SEED_ADMIN_EMAIL: z.email(),
    SEED_ADMIN_PASSWORD: z.string().min(12),
    SEED_ADMIN_NAME: z.string().min(1).default("Owner"),
  })
  .parse(process.env);

if (process.env.NODE_ENV === "production" && seedEnv.SEED_ADMIN_PASSWORD.includes("change-this")) {
  throw new Error("SEED_ADMIN_PASSWORD still has its example value");
}

const runtime = createRuntime(readEnv());
try {
  const result = await ensureOwner(runtime, {
    email: seedEnv.SEED_ADMIN_EMAIL,
    password: seedEnv.SEED_ADMIN_PASSWORD,
    name: seedEnv.SEED_ADMIN_NAME,
  });
  runtime.logger.info({ email: seedEnv.SEED_ADMIN_EMAIL, result }, "seed: owner");
} finally {
  await runtime.close();
}

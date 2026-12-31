import { readEnv } from "../src/env.ts";
import { createRuntime, type Runtime, type RuntimeOverrides } from "../src/main.ts";

/** A runtime wired to the integration-test database and Redis, with OTP codes captured. */
export function createTestRuntime(
  extra: { env?: Record<string, string>; overrides?: Omit<RuntimeOverrides, "otp" | "email"> } = {},
) {
  const sentCodes = new Map<string, string>();
  /** Codes "emailed" during the test, by address. */
  const emailCodes = new Map<string, string>();
  /** Welcome emails "sent" during the test: address → first name. */
  const welcomes = new Map<string, string | null>();
  const runtime = createRuntime(
    readEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "fatal",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6399/15",
      BETTER_AUTH_SECRET: "integration-test-secret-integration-test",
      BETTER_AUTH_URL: "http://localhost:4000",
      ADMIN_URL: "http://localhost:3000",
      ...extra.env,
    }),
    {
      ...extra.overrides,
      otp: { send: async (phone, code) => void sentCodes.set(phone, code) },
      email: {
        sendCode: async (address, code) => void emailCodes.set(address, code),
        sendWelcome: async (address, name) => void welcomes.set(address, name),
      },
    },
  );
  return { runtime, sentCodes, emailCodes, welcomes };
}

export function jsonRequest(
  runtime: Runtime,
  method: string,
  path: string,
  body?: unknown,
  cookie?: string,
) {
  return runtime.app.request(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:3000",
      ...(cookie ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Signs in with email + password and returns the session cookie. */
export async function signIn(runtime: Runtime, email: string, password: string): Promise<string> {
  const res = await jsonRequest(runtime, "POST", "/api/auth/sign-in/email", { email, password });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

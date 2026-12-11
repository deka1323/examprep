import * as Application from "expo-application";
import { Platform } from "react-native";

import { API_URL, APP_BUILD } from "./config.ts";
import { readToken, writeToken } from "./token.ts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Thrown when the API says this build is too old (HTTP 426). */
export class UpgradeRequired extends ApiError {}

/** The body of a 402: PRO_REQUIRED (with the feature and its details) or DAILY_LIMIT. */
export type PaymentBody = { error?: string; feature?: string } & Record<string, unknown>;

/** Thrown when the student's plan doesn't cover it (HTTP 402): the "This is in Pro" sheet opens. */
export class PaymentRequired extends ApiError {
  constructor(
    status: number,
    code: string,
    message: string,
    readonly body: PaymentBody,
  ) {
    super(status, code, message);
  }
}

let paymentRequired: ((body: PaymentBody) => void) | null = null;
/** Registers what happens on a 402 (the billing module opens the Pro sheet). */
export function onPaymentRequired(handler: (body: PaymentBody) => void) {
  paymentRequired = handler;
}

let upgradeRequired: (() => void) | null = null;
/** Registers what happens on a 426 (the updates module shows "Please update"). */
export function onUpgradeRequired(handler: () => void) {
  upgradeRequired = handler;
}

let signupRequired: (() => void) | null = null;
/** Registers what happens when a guest must sign up to go on (HTTP 403 SIGNUP_REQUIRED). */
export function onSignupRequired(handler: () => void) {
  signupRequired = handler;
}

/**
 * The phone's Android ID (it survives reinstalls of this app), so a guest's free days aren't
 * reset by reinstalling. The server only keeps a keyed hash of it.
 */
const DEVICE_ID = (() => {
  if (Platform.OS !== "android") return null;
  try {
    return Application.getAndroidId();
  } catch {
    return null;
  }
})();

/** Thrown when there is no connection: callers keep working offline where they can. */
export class Offline extends Error {}

let tokenPromise: Promise<string> | null = null;

/**
 * A session for this install. The first launch gets an anonymous one, so studying starts at
 * once; signing in with a phone number later keeps everything.
 */
export function ensureSession(): Promise<string> {
  tokenPromise ??= (async () => {
    const existing = await readToken();
    if (existing) return existing;
    const response = await request(
      "/api/auth/sign-in/anonymous",
      { method: "POST", body: {} },
      null,
    );
    const token = response.headers.get("set-auth-token");
    if (!token) throw new ApiError(response.status, "NO_SESSION", "could not start a session");
    await writeToken(token);
    return token;
  })().catch((error: unknown) => {
    tokenPromise = null;
    throw error;
  });
  return tokenPromise;
}

/** Forgets this install's session (after the account is deleted): the next call starts a guest. */
export async function forgetSession(): Promise<void> {
  await writeToken(null);
  tokenPromise = null;
}

/** Replaces the session (after sign-in) and forgets the old one. */
export async function replaceSession(token: string): Promise<void> {
  await writeToken(token);
  tokenPromise = Promise.resolve(token);
}

interface RequestInit {
  method?: string;
  body?: unknown;
  /** The caller explains a 402 itself (no Pro sheet). */
  quiet?: boolean;
}

async function request(path: string, init: RequestInit, token: string | null): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: init.method ?? "GET",
      headers: {
        "X-App-Build": String(APP_BUILD),
        ...(DEVICE_ID ? { "X-Device-Id": DEVICE_ID } : {}),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    // eslint-disable-next-line no-console -- development only: why a request failed
    if (__DEV__) console.warn(`[api] ${init.method ?? "GET"} ${API_URL}${path} failed:`, error);
    throw new Offline("no connection");
  }
  if (response.status === 426) {
    upgradeRequired?.();
    throw new UpgradeRequired(426, "UPGRADE_REQUIRED", "please update");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as PaymentBody & { message?: string };
    if (response.status === 402) {
      if (!init.quiet) paymentRequired?.(body);
      throw new PaymentRequired(
        402,
        body.error ?? "PAYMENT_REQUIRED",
        body.message ?? "needs Pro",
        body,
      );
    }
    if (response.status === 403 && body.error === "SIGNUP_REQUIRED") signupRequired?.();
    throw new ApiError(
      response.status,
      body.error ?? "ERROR",
      body.message ?? `request failed (${response.status})`,
    );
  }
  return response;
}

/** The body as JSON; nothing for an empty reply (204). */
async function json<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Calls the student API (/v1) with this install's session. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await ensureSession();
  try {
    return await json<T>(await request(`/v1${path}`, init, token));
  } catch (error) {
    // The session was removed on the server (e.g. account deleted): start a fresh one once.
    if (error instanceof ApiError && error.status === 401) {
      await writeToken(null);
      tokenPromise = null;
      const fresh = await ensureSession();
      return await json<T>(await request(`/v1${path}`, init, fresh));
    }
    throw error;
  }
}

/** Calls Better Auth (/api/auth) with this install's session; returns the response. */
export async function auth(path: string, body: unknown): Promise<Response> {
  return request(`/api/auth${path}`, { method: "POST", body }, await ensureSession());
}

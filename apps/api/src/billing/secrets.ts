import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Small crypto helpers for creator data: bank account numbers and PAN are encrypted at rest
 * (AES-256-GCM), invite tokens are stored only as hashes, and link clicks keep only a keyed hash
 * of the network they came from.
 */

export type DataKey = Buffer;

/**
 * The key that encrypts creator bank and PAN details. From CREATOR_DATA_KEY (32 random bytes,
 * base64) when set, else derived from the auth secret. Never change it once data is stored:
 * existing values could no longer be read.
 */
export function dataKey(env: { CREATOR_DATA_KEY?: string; BETTER_AUTH_SECRET: string }): DataKey {
  if (env.CREATOR_DATA_KEY) {
    const key = Buffer.from(env.CREATOR_DATA_KEY, "base64");
    if (key.length !== 32) throw new Error("CREATOR_DATA_KEY must be 32 bytes, base64-encoded");
    return key;
  }
  return createHash("sha256").update(`creator-data:${env.BETTER_AUTH_SECRET}`).digest();
}

/** "v1." + base64url(iv | tag | ciphertext). */
export function encrypt(key: DataKey, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

export function decrypt(key: DataKey, sealed: string): string {
  if (!sealed.startsWith("v1.")) throw new Error("unknown encryption format");
  const raw = Buffer.from(sealed.slice(3), "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

/** A fresh invite token (shown once in the link) and the hash that is stored. */
export function newInviteToken() {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function sameToken(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The network an address belongs to (IPv4 /24, IPv6 /48), as a keyed hash. Phones on mobile data
 * change address within a carrier's range, so the network, not the address, is what links a tap
 * on a creator's link to the install that follows. The address itself is never stored.
 */
export function networkHash(secret: DataKey, ip: string | null | undefined): string | null {
  if (!ip) return null;
  const address = ip.trim().replace(/^::ffff:/, "");
  let network: string;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(address)) network = address.split(".").slice(0, 3).join(".");
  else if (address.includes(":")) network = address.toLowerCase().split(":").slice(0, 3).join(":");
  else return null;
  return createHmac("sha256", secret).update(`net:${network}`).digest("hex");
}

/** The phone model in an Android user agent ("…; SM-A145F Build/…" → "sm-a145f"). */
export function deviceModel(userAgent: string | null | undefined): string | null {
  const match = /Android [\d.]+;(?: [a-z]{2}[-_][a-z]{2};)? ([^;)]+?)(?: Build\/|\))/i.exec(
    userAgent ?? "",
  );
  const model = match?.[1]?.trim().toLowerCase();
  return model && model !== "k" && model.length <= 60 ? model : null;
}

/** "••••4321" */
export const masked = (last4: string | null | undefined) => (last4 ? `••••${last4}` : null);

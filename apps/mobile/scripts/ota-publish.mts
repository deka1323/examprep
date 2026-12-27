/**
 * Publishes the JavaScript and images of this checkout as an over-the-air update. Run by
 * .github/workflows/app-update.yml after `expo export --platform android --output-dir dist-ota`.
 *
 * Everything phones will be told is signed here: the update, its way back to what is live now,
 * and its way back to the code inside the installed app. The server never has the key.
 *
 *   EXPO_PUBLIC_API_URL, OTA_CHANNEL, OTA_RUNTIME_VERSION   as in the build
 *   OTA_PRIVATE_KEY      the channel's key (PEM)
 *   OTA_PUBLISH_TOKEN    the API's OTA_PUBLISH_TOKEN
 *   OTA_MESSAGE          what changed, for the admin panel
 *   OTA_ROLLOUT          share of phones at first, 0-100
 */
import { execFileSync } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  randomUUID,
  sign,
  verify,
  X509Certificate,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist-ota");
const base = `${env("EXPO_PUBLIC_API_URL").replace(/\/$/, "")}/updates`;
const channel = env("OTA_CHANNEL");
const runtimeVersion = env("OTA_RUNTIME_VERSION");
const key = createPrivateKey(env("OTA_PRIVATE_KEY"));
const certificate = new X509Certificate(readFileSync(join(root, "certs", `ota-${channel}.pem`)));

interface Asset {
  hash: string;
  key: string;
  contentType: string;
  fileExtension?: string;
  url: string;
}
interface Manifest {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: Asset;
  assets: Asset[];
  metadata: Record<string, string>;
  extra: Record<string, unknown>;
}

async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(`${base}/publish${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env("OTA_PUBLISH_TOKEN")}`, ...init.headers },
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, ok: response.ok, body };
}
const post = (path: string, body: unknown) =>
  call(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
function must<T>(what: string, result: { ok: boolean; status: number; body: unknown }): T {
  if (!result.ok) throw new Error(`${what}: ${result.status} ${JSON.stringify(result.body)}`);
  return result.body as T;
}

/** The exact text, and its signature as phones expect it. Checked against the app's certificate. */
function signed(value: unknown) {
  const body = JSON.stringify(value);
  const sig = sign("RSA-SHA256", Buffer.from(body), key);
  if (!verify("RSA-SHA256", Buffer.from(body), certificate.publicKey, sig))
    throw new Error(`OTA_PRIVATE_KEY does not match certs/ota-${channel}.pem`);
  return {
    body,
    signature: `sig="${sig.toString("base64")}", keyid="${channel}", alg="rsa-v1_5-sha256"`,
  };
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  json: "application/json",
};

const files = new Map<string, { bytes: Buffer; contentType: string }>();
/** `path` in the export; `assetKey` is what the app knows a file it already has by. */
function asset(path: string, assetKey: string | null, ext: string | null): Asset {
  const bytes = readFileSync(join(dist, path));
  const hash = createHash("sha256").update(bytes).digest("base64url");
  const contentType = ext ? (TYPES[ext] ?? "application/octet-stream") : "application/javascript";
  files.set(hash, { bytes, contentType });
  return {
    hash,
    key: assetKey ?? createHash("md5").update(bytes).digest("hex"),
    contentType,
    ...(ext ? { fileExtension: `.${ext}` } : {}),
    url: `${base}/assets/${hash}`,
  };
}

const state = await call(`/runtimes/${runtimeVersion}`);
if (state.status === 404 && state.body.error === "UNKNOWN_RUNTIME") {
  console.error(
    `::error::No installed app can take this update: something outside JavaScript changed (a native module, a permission, the icon, or the Expo version). Build and release a new app instead.`,
  );
  process.exit(1);
}
const { live } = must<{ live: Manifest | null }>("reading the live update", state);

const metadata = JSON.parse(readFileSync(join(dist, "metadata.json"), "utf8")) as {
  fileMetadata: { android: { bundle: string; assets: Array<{ path: string; ext: string }> } };
};
const { bundle, assets } = metadata.fileMetadata.android;
const expoClient = JSON.parse(
  execFileSync("node_modules/.bin/expo", ["config", "--json", "--type", "public"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }),
) as unknown;

const launchAsset = asset(bundle, null, null);
const others = [...new Map(assets.map((a) => [a.path, a])).values()].map((a) =>
  asset(a.path, basename(a.path), a.ext),
);
// Phones take the newest: each way back is dated just after what it undoes.
const now = Date.now();
const at = (offset: number) => new Date(now + offset).toISOString();

const id = randomUUID();
// Signed before anything is uploaded: a wrong key stops here.
const update = {
  message: env("OTA_MESSAGE").slice(0, 300),
  gitSha: process.env.GITHUB_SHA ?? null,
  rolloutPct: Number(process.env.OTA_ROLLOUT ?? "0"),
  update: signed({
    id,
    createdAt: at(0),
    runtimeVersion,
    launchAsset,
    assets: others,
    metadata: {},
    extra: { expoClient },
  } satisfies Manifest),
  undo: live ? signed({ ...live, id: randomUUID(), createdAt: at(1000) }) : null,
  embedded: signed({ type: "rollBackToEmbedded", parameters: { commitTime: at(2000) } }),
};

const { missing } = must<{ missing: string[] }>(
  "checking files",
  await post("/assets/missing", { hashes: [...files.keys()] }),
);
let sent = 0;
for (const hash of missing) {
  const file = files.get(hash)!;
  must(
    `uploading ${hash}`,
    await call(`/assets/${hash}`, {
      method: "PUT",
      headers: { "Content-Type": file.contentType },
      body: new Uint8Array(file.bytes),
    }),
  );
  sent += file.bytes.length;
}

must("publishing", await post("/updates", update));
console.log(
  `Published ${id} to ${process.env.OTA_ROLLOUT ?? "0"}% of phones: ${missing.length} of ${files.size} files uploaded (${(sent / 1e6).toFixed(1)} MB).`,
);

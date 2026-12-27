import { existsSync } from "node:fs";
import { join } from "node:path";

import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * app.json, plus over-the-air updates for the builds GitHub makes. The workflows set:
 *  - OTA_CHANNEL: "preview" (tester APKs, the qa API) or "production" (Play, the live API). Each
 *    has its own signing certificate in certs/, so a tester update can never reach students;
 *  - OTA_RUNTIME_VERSION: the fingerprint of everything outside JavaScript (scripts/runtime.sh).
 * Without them (development, or before the certificate exists) updates are off.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const base = config as ExpoConfig;
  const channel = process.env.OTA_CHANNEL;
  const api = process.env.EXPO_PUBLIC_API_URL;
  const certificate = `./certs/ota-${channel}.pem`;
  if (!channel || !api || !existsSync(join(__dirname, certificate)))
    return { ...base, updates: { enabled: false } };
  return {
    ...base,
    runtimeVersion: process.env.OTA_RUNTIME_VERSION || "unset",
    updates: {
      enabled: true,
      url: `${api.replace(/\/$/, "")}/updates`,
      // Start at once with what is on the phone; a new update downloads in the background and
      // starts the next time the app opens.
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
      codeSigningCertificate: certificate,
      codeSigningMetadata: { keyid: channel, alg: "rsa-v1_5-sha256" },
      // Our server sends whole files.
      enableBsdiffPatchSupport: false,
    },
  };
};

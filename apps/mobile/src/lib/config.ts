import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * The computer running Metro, as the phone sees it (e.g. "10.0.0.5"). On a phone "localhost" is
 * the phone itself, so in development the app reaches the local API through this address.
 */
function devHost(): string {
  if (Platform.OS === "web") return "localhost";
  const hostUri = Constants.expoConfig?.hostUri; // "10.0.0.5:8081"
  return hostUri?.split(":")[0] || "localhost";
}

/** The API. Set EXPO_PUBLIC_API_URL per build profile; development defaults to the local API. */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost()}:4000`;

/**
 * Live quizzes (Socket.IO). In production Nginx serves /socket.io/ on the API's domain; in
 * development the realtime service runs on its own port.
 */
export const REALTIME_URL =
  process.env.EXPO_PUBLIC_REALTIME_URL ??
  (process.env.EXPO_PUBLIC_API_URL ? API_URL : `http://${devHost()}:4100`);

/**
 * "Continue with Google": the OAuth web client id (the same one the API checks tokens against).
 * Unset: the app offers email sign-up only.
 */
export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || null;

/** This build's number, sent with every request so the API can ask old builds to update. */
export const APP_BUILD = Number(
  Platform.OS === "android" ? (Constants.nativeBuildVersion ?? "1") : "1",
);
export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";

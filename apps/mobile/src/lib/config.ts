import Constants from "expo-constants";
import { Platform } from "react-native";

/** The API. Set EXPO_PUBLIC_API_URL per build profile; development defaults to the local API. */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000";

/**
 * Live quizzes (Socket.IO). In production Nginx serves /socket.io/ on the API's domain; in
 * development the realtime service runs on its own port.
 */
export const REALTIME_URL =
  process.env.EXPO_PUBLIC_REALTIME_URL ??
  (API_URL.includes("localhost") ? "http://localhost:4100" : API_URL);

/** This build's number, sent with every request so the API can ask old builds to update. */
export const APP_BUILD = Number(
  Platform.OS === "android" ? (Constants.nativeBuildVersion ?? "1") : "1",
);
export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";

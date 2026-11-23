import Constants from "expo-constants";
import { Platform } from "react-native";

/** The API. Set EXPO_PUBLIC_API_URL per build profile; development defaults to the local API. */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000";

/** This build's number, sent with every request so the API can ask old builds to update. */
export const APP_BUILD = Number(
  Platform.OS === "android" ? (Constants.nativeBuildVersion ?? "1") : "1",
);
export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";

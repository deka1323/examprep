import Constants, { ExecutionEnvironment } from "expo-constants";

/**
 * Running inside the Expo Go app (previewing on a phone without a development build). Expo Go
 * has only its own bundled native modules: no MMKV, no Play billing.
 */
export const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
  Constants.appOwnership === "expo";

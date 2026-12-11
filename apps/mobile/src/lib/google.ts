import { Platform } from "react-native";

import { auth, replaceSession } from "./api.ts";
import { GOOGLE_WEB_CLIENT_ID } from "./config.ts";
import { isExpoGo } from "./expo-go.ts";

/** "Continue with Google" works in Android builds that have the client id (not Expo Go, not web). */
export const googleAvailable =
  Platform.OS === "android" && Boolean(GOOGLE_WEB_CLIENT_ID) && !isExpoGo;

let configured = false;

/**
 * Signs in with the Google account the student picks. The guest's session goes with it, so
 * everything done as a guest moves to the account (the server merges it).
 * "cancelled" when they closed the account picker.
 */
export async function signInWithGoogle(): Promise<"ok" | "cancelled"> {
  if (!googleAvailable || !GOOGLE_WEB_CLIENT_ID) throw new Error("Google sign-in is not available");
  // Loaded here, not at the top: Expo Go and the web don't have the native module.
  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } =
    await import("@react-native-google-signin/google-signin");
  if (!configured) {
    GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
    configured = true;
  }
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // Always show the account picker (shared phones: the right account, not the last one).
  await GoogleSignin.signOut().catch(() => undefined);
  let idToken: string | null;
  try {
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) return "cancelled";
    idToken = response.data.idToken;
  } catch (error) {
    if (isErrorWithCode(error) && error.code === statusCodes.SIGN_IN_CANCELLED) return "cancelled";
    throw error;
  }
  if (!idToken) throw new Error("Google gave no ID token");
  const reply = await auth("/sign-in/social", { provider: "google", idToken: { token: idToken } });
  const token = reply.headers.get("set-auth-token");
  if (token) await replaceSession(token);
  return "ok";
}

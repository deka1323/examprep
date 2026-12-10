import type { QueryClient } from "@tanstack/react-query";
import { Directory, Paths } from "expo-file-system";
import { Platform } from "react-native";

import { api, forgetSession } from "./api.ts";
import { useMock } from "./mock.ts";
import { useSession } from "./session.ts";
import { resetSettings } from "./settings.ts";
import { storage } from "./storage.ts";

/**
 * Deletes the student's account on the server, then everything about it on this phone: the
 * session, cached screens, settings, unsent answers and saved notes. The app starts over as a
 * fresh install. Can't be undone.
 */
export async function deleteAccount(queryClient: QueryClient) {
  await api("/me", { method: "DELETE", body: { confirm: "DELETE" } });
  await forgetSession();
  useSession.getState().clear();
  useMock.setState(useMock.getInitialState());
  queryClient.clear();
  storage.clearAll();
  resetSettings();
  if (Platform.OS !== "web") {
    try {
      const notes = new Directory(Paths.document, "notes");
      if (notes.exists) notes.delete();
    } catch {
      // Saved notes are only copies of public files; nothing personal is lost if one stays.
    }
  }
}

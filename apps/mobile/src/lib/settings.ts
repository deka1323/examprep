import { create } from "zustand";

import { api } from "./api.ts";
import { readJson, writeJson } from "./storage.ts";
import type { Lang, ReadingTheme } from "./types.ts";

export interface Settings {
  appLanguage: Lang;
  /** Language a question is shown in first; the other is one tap away. */
  questionLanguage: Lang;
  /** Show both languages, one under the other. */
  showBilingual: boolean;
  /** The student's A− / A+ reading size (0.8–2.0). */
  fontScale: number;
  theme: ReadingTheme;
  dailyGoal: number;
  primaryPaperId: string | null;
  onboarded: boolean;
  /** Questions kept on the phone for offline practice (smaller for low data). */
  packSize: number;
}

const KEY = "settings";
const defaults: Settings = {
  appLanguage: "as",
  questionLanguage: "as",
  showBilingual: false,
  fontScale: 1,
  theme: "SYSTEM",
  dailyGoal: 30,
  primaryPaperId: null,
  onboarded: false,
  packSize: 150,
};

interface SettingsStore extends Settings {
  update: (patch: Partial<Settings>) => void;
}

/** Profile fields kept on the server too, so a reinstall or a second phone keeps them. */
function toProfile(patch: Partial<Settings>) {
  const out: Record<string, unknown> = {};
  if (patch.appLanguage) out.appLanguage = patch.appLanguage.toUpperCase();
  if (patch.questionLanguage) out.questionLanguage = patch.questionLanguage.toUpperCase();
  if (patch.showBilingual !== undefined) out.showBilingual = patch.showBilingual;
  if (patch.fontScale !== undefined) out.readingFontScale = patch.fontScale;
  if (patch.theme) out.readingTheme = patch.theme;
  if (patch.dailyGoal !== undefined) out.dailyGoalQuestions = patch.dailyGoal;
  return out;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...defaults,
  ...readJson<Partial<Settings>>(KEY),
  update: (patch) => {
    set(patch);
    const { update: _update, ...settings } = { ...get(), ...patch };
    writeJson(KEY, settings);
    const profile = toProfile(patch);
    if (Object.keys(profile).length) {
      // Best effort: the phone's copy is the one in use; the server copy catches up later.
      api("/me/profile", { method: "PUT", body: profile }).catch(() => undefined);
    }
  },
}));

export const clampScale = (value: number) =>
  Math.round(Math.min(2, Math.max(0.8, value)) * 10) / 10;

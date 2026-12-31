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
  /** The exam the app is showing now (Tests, Notes, Study); null = all the student's exams. */
  currentPaperId: string | null;
  onboarded: boolean;
  /** Questions kept on the phone for offline practice (smaller for low data). */
  packSize: number;
}

const KEY = "settings";
const defaults: Settings = {
  appLanguage: "en",
  questionLanguage: "en",
  showBilingual: false,
  fontScale: 1,
  theme: "SYSTEM",
  dailyGoal: 30,
  primaryPaperId: null,
  currentPaperId: null,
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

/**
 * Saved settings. Until v2 onboarding set the whole app to the question language; students
 * found Assamese instructions harder than the English ones they know from other apps, so the
 * app text goes back to English once (the question language is kept). Settings can change it.
 */
function saved(): Partial<Settings> {
  const stored = readJson<Partial<Settings> & { version?: number }>(KEY);
  if (!stored) return {};
  let migrated = stored;
  if ((migrated.version ?? 1) < 2)
    migrated = { ...migrated, appLanguage: "en" as Lang, version: 2 };
  // v3: "All exams" became the default view (it used to be the main exam).
  if ((migrated.version ?? 1) < 3) migrated = { ...migrated, currentPaperId: null, version: 3 };
  if (migrated !== stored) writeJson(KEY, migrated);
  return migrated;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...defaults,
  ...saved(),
  update: (patch) => {
    set(patch);
    const { update: _update, ...settings } = { ...get(), ...patch };
    writeJson(KEY, { ...settings, version: 3 });
    const profile = toProfile(patch);
    if (Object.keys(profile).length) {
      // Best effort: the phone's copy is the one in use; the server copy catches up later.
      api("/me/profile", { method: "PUT", body: profile }).catch(() => undefined);
    }
  },
}));

export const clampScale = (value: number) =>
  Math.round(Math.min(2, Math.max(0.8, value)) * 10) / 10;

/** Back to a fresh install's settings (after the account is deleted). Nothing is sent. */
export function resetSettings() {
  writeJson(KEY, null);
  useSettings.setState({ ...defaults });
}

/** After logging out: the exams go, how the phone's reader likes the app stays. Nothing is sent. */
export function forgetStudentSettings() {
  const { appLanguage, questionLanguage, showBilingual, fontScale, theme, packSize } =
    useSettings.getState();
  const kept = {
    ...defaults,
    appLanguage,
    questionLanguage,
    showBilingual,
    fontScale,
    theme,
    packSize,
  };
  writeJson(KEY, { ...kept, version: 3 });
  useSettings.setState(kept);
}

import { isExpoGo } from "./expo-go.ts";

/** The subset of MMKV the app uses. */
interface KeyValueStore {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): boolean | void;
  clearAll(): void;
}

/**
 * Expo Go ships only its bundled native modules, and MMKV (a Nitro module) is not one of them.
 * There the app keeps state in memory so screens can be previewed on a phone; it is lost when
 * Expo Go reloads. Development and release builds always use MMKV.
 */
function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getString: (key) => map.get(key),
    set: (key, value) => void map.set(key, value),
    remove: (key) => map.delete(key),
    clearAll: () => map.clear(),
  };
}

function createStore(): KeyValueStore {
  if (isExpoGo) return memoryStore();
  try {
    // Loaded lazily so Expo Go (and any build missing the native module) never touches it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/consistent-type-imports
    const { createMMKV } = require("react-native-mmkv") as typeof import("react-native-mmkv");
    return createMMKV({ id: "examprep" });
  } catch {
    // The native module is missing from this build: keep app state in memory instead.
    return memoryStore();
  }
}

/**
 * Fast synchronous storage for app state that must survive restarts: settings, the session in
 * progress, attempts waiting to be sent. (The session token lives in secure storage instead.)
 */
export const storage: KeyValueStore = createStore();

export function readJson<T>(key: string): T | null {
  const raw = storage.getString(key);
  if (raw === undefined) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  if (value === null || value === undefined) storage.remove(key);
  else storage.set(key, JSON.stringify(value));
}

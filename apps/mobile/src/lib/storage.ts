import { createMMKV } from "react-native-mmkv";

/**
 * Fast synchronous storage for app state that must survive restarts: settings, the session in
 * progress, attempts waiting to be sent. (The session token lives in secure storage instead.)
 */
export const storage = createMMKV({ id: "examprep" });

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

import { useSettings } from "@/lib/settings.ts";
import type { Lang } from "@/lib/types.ts";

import { as, en, type Key } from "./strings.ts";

const tables = { as, en } as const;

export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  let text = tables[lang][key];
  if (vars)
    for (const [name, value] of Object.entries(vars))
      text = text.replaceAll(`{${name}}`, String(value));
  return text;
}

/** Interface text in the app language, plus `pick` for the API's bilingual fields. */
export function useT() {
  const lang = useSettings((s) => s.appLanguage);
  return {
    lang,
    t: (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars),
    /** The Assamese name when the app is in Assamese and one exists, else the English one. */
    pick: (value: { nameEn: string; nameAs?: string | null } | null | undefined) =>
      value ? (lang === "as" && value.nameAs ? value.nameAs : value.nameEn) : "",
  };
}

export type { Key };

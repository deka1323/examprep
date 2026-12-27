import type { Database } from "@examprep/db";

import { renderTexts, type RenderedMathMap } from "../math.ts";

/** A question as the app shows it: both languages, the key and explanations (practice gives
 * feedback straight away and must work offline), the topic chip, and the student's bookmark. */
export interface AppQuestion {
  id: string;
  number: number;
  format: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  optionCount: number;
  correctOption: number;
  pyqYear: number | null;
  isCurrentAffairs: boolean;
  topic: { id: string; path: string; nameEn: string; nameAs: string | null } | null;
  translations: Partial<
    Record<
      "as" | "en",
      {
        stem: string;
        options: string[];
        explanation: string | null;
        optionRationales: Array<string | null> | null;
        isMachineTranslated: boolean;
        /** Maths in the text as SVG, keyed "I:<tex>" (inline) / "D:<tex>" (display). */
        math: RenderedMathMap | null;
      }
    >
  >;
  bookmarked: boolean;
  note: string | null;
}

/** Loads questions in the given order (unknown ids are dropped). */
export async function loadQuestions(
  db: Database,
  ids: string[],
  userId: string,
): Promise<AppQuestion[]> {
  if (ids.length === 0) return [];
  const rows = await db.question.findMany({
    where: { id: { in: ids } },
    include: {
      translations: true,
      topics: { where: { isPrimary: true }, include: { topic: true } },
      userStates: { where: { userId }, select: { isBookmarked: true, note: true } },
    },
  });
  await fillMissingMath(
    db,
    rows.flatMap((row) => row.translations),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const q = byId.get(id);
    if (!q) return [];
    const topic = q.topics[0]?.topic;
    const translations: AppQuestion["translations"] = {};
    for (const t of q.translations) {
      translations[t.language === "AS" ? "as" : "en"] = {
        stem: t.stem,
        options: t.options as string[],
        explanation: t.explanation,
        optionRationales: (t.optionRationales as Array<string | null> | null) ?? null,
        isMachineTranslated: t.isMachineTranslated,
        math: (t.renderedMath as RenderedMathMap | null) ?? null,
      };
    }
    return [
      {
        id: q.id,
        number: q.number,
        format: q.format,
        difficulty: q.difficulty,
        optionCount: q.optionCount,
        correctOption: q.correctOption,
        pyqYear: q.origin === "PYQ_OFFICIAL" ? q.pyqYear : null,
        isCurrentAffairs: q.isCurrentAffairs,
        topic: topic
          ? { id: topic.id, path: topic.path, nameEn: topic.nameEn, nameAs: topic.nameAs }
          : null,
        translations,
        bookmarked: q.userStates[0]?.isBookmarked ?? false,
        note: q.userStates[0]?.note ?? null,
      },
    ];
  });
}

/** A question as printed in its paper: no key, no explanation. */
export interface PaperQuestion {
  id: string;
  translations: Partial<
    Record<"as" | "en", { stem: string; options: string[]; math: RenderedMathMap | null }>
  >;
}

/** Loads questions to read, in the given order, without anything that gives the answer away. */
export async function loadPaperQuestions(db: Database, ids: string[]): Promise<PaperQuestion[]> {
  const translations = await db.questionTranslation.findMany({
    where: { questionId: { in: ids } },
  });
  await fillMissingMath(db, translations);
  const byId = new Map<string, PaperQuestion>(ids.map((id) => [id, { id, translations: {} }]));
  for (const t of translations) {
    const options = t.options as string[];
    const printed = [t.stem, ...options].join("\n");
    // The stored drawings cover the explanation too: keep only those of the printed text.
    const math = Object.entries((t.renderedMath as RenderedMathMap | null) ?? {}).filter(([key]) =>
      printed.includes(key.slice(2)),
    );
    byId.get(t.questionId)!.translations[t.language === "AS" ? "as" : "en"] = {
      stem: t.stem,
      options,
      math: math.length ? Object.fromEntries(math) : null,
    };
  }
  return [...byId.values()];
}

/**
 * Questions approved before maths rendering existed (or edited outside the admin API) get their
 * SVGs the first time they are served, and keep them.
 */
async function fillMissingMath(
  db: Database,
  translations: Array<{
    questionId: string;
    language: "AS" | "EN";
    stem: string;
    options: unknown;
    explanation: string | null;
    renderedMath: unknown;
  }>,
) {
  for (const t of translations) {
    if (t.renderedMath !== null) continue;
    const texts = [t.stem, ...(t.options as string[]), t.explanation];
    if (!texts.some((text) => text?.includes("$"))) continue;
    const math = await renderTexts(texts);
    if (!math) continue;
    t.renderedMath = math;
    await db.questionTranslation.update({
      where: { questionId_language: { questionId: t.questionId, language: t.language } },
      data: { renderedMath: math as object },
    });
  }
}

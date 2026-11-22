import type { Database } from "@examprep/db";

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

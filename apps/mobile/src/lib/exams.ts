import { useQuery } from "@tanstack/react-query";

import { api } from "./api.ts";
import { useSettings } from "./settings.ts";
import type { CatalogExam, Lang, Me } from "./types.ts";

export interface MyPaper {
  id: string;
  isPrimary: boolean;
  /** Short label for chips and badges, e.g. "ADRE III · Graduate". */
  label: string;
  examId: string;
  ready: boolean;
  hasPhysicalTest: boolean;
}

/** A paper's short name: the exam's short name, plus the paper when the exam has several. */
export function paperLabel(
  exam: Pick<CatalogExam, "nameEn" | "nameAs" | "shortNameEn" | "shortNameAs">,
  paper: { code: string; nameEn: string; nameAs: string | null },
  lang: Lang,
  examPaperCount = 1,
): string {
  const examName =
    (lang === "as" ? (exam.shortNameAs ?? exam.nameAs) : null) ?? exam.shortNameEn ?? exam.nameEn;
  if (paper.code === "WRITTEN" || examPaperCount <= 1) return examName;
  const paperName = lang === "as" && paper.nameAs ? paper.nameAs : paper.nameEn;
  return `${examName} · ${paperName}`;
}

/**
 * The exams the student is preparing for (main one first), with labels from the catalog. Both
 * queries are kept on the phone, so this works offline after the first load.
 */
export function useMyExams() {
  const lang = useSettings((s) => s.appLanguage);
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogExam[]>("/catalog"),
    staleTime: 6 * 60 * 60 * 1000,
  });
  const targets = me.data?.targets ?? [];
  const papers: MyPaper[] = targets.flatMap((target) => {
    for (const exam of catalog.data ?? []) {
      const paper = exam.papers.find((p) => p.id === target.examPaperId);
      if (paper)
        return [
          {
            id: paper.id,
            isPrimary: target.isPrimary,
            label: paperLabel(exam, paper, lang, exam.papers.length),
            examId: exam.id,
            ready: paper.ready,
            hasPhysicalTest: paper.hasPhysicalTest,
          },
        ];
    }
    return [];
  });
  return {
    papers,
    ids: papers.map((p) => p.id),
    loading: me.isPending || catalog.isPending,
    error: me.error ?? catalog.error,
    refetch: () => Promise.all([me.refetch(), catalog.refetch()]),
  };
}

/**
 * What the app is showing now: all the student's exams (the default) or the one chosen in the
 * exam switcher. Mock tests, previous papers, notes and study follow it; daily practice and
 * quizzes always mix all the student's exams.
 *
 * - `all`: every exam (never with a single exam: then that one is simply the exam).
 * - `current`: the exam chosen; null while showing all.
 * - `scope`: the exams in view (all of them, or the one chosen).
 * - `single`: one exam for pages that need exactly one (Progress): the chosen one, else the main.
 */
export function useCurrentExam() {
  const exams = useMyExams();
  const chosen = useSettings((s) => s.currentPaperId);
  const update = useSettings((s) => s.update);
  const picked = exams.papers.find((p) => p.id === chosen) ?? null;
  const main = exams.papers.find((p) => p.isPrimary) ?? exams.papers[0] ?? null;
  const several = exams.papers.length > 1;
  const all = several && !picked;
  const current = all ? null : (picked ?? main);
  return {
    ...exams,
    all,
    current,
    scope: all ? exams.papers : current ? [current] : [],
    single: picked ?? main,
    /** An exam's id, or null for all exams. */
    setCurrent: (id: string | null) => update({ currentPaperId: id }),
  };
}

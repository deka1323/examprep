import { Ionicons } from "@expo/vector-icons";
import { useQueries } from "@tanstack/react-query";
import { router } from "expo-router";
import { View } from "react-native";

import { IconTile } from "@/components/feature-tile.tsx";
import { Rise } from "@/components/motion.tsx";
import { Loading, Message, PressableScale, ProgressBar, Skeleton, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useCurrentExam, type MyPaper } from "@/lib/exams.ts";
import { pyqQuery, pyqTotals, sortTests, testsQuery } from "@/lib/papers.ts";
import { useTheme } from "@/lib/theme.tsx";

import { MockTests } from "./mock-tests.tsx";
import { PyqPapers } from "./pyq-papers.tsx";

export type PapersKind = "mocks" | "pyq";

/** One exam's mock tests or previous papers. */
export function ExamPapers({ kind, paper }: { kind: PapersKind; paper: MyPaper }) {
  return kind === "mocks" ? (
    <MockTests key={paper.id} paperId={paper.id} />
  ) : (
    <PyqPapers key={paper.id} paperId={paper.id} label={paper.label} />
  );
}

/**
 * Mock tests or previous papers, exam first: one slim row per exam the student prepares for,
 * saying what is inside. A tap opens that exam's papers. With a single exam there is nothing to
 * choose, so its papers show at once. The exam picked in the switcher comes first.
 */
export function ExamList({ kind }: { kind: PapersKind }) {
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const exams = useCurrentExam();
  const only = exams.papers.length === 1 ? exams.papers[0]! : null;

  if (exams.papers.length === 0) {
    if (exams.loading) return <Loading />;
    return (
      <Message
        title={exams.error ? t("somethingWrong") : t("feedChooseExams")}
        action={exams.error ? t("retry") : t("change")}
        onAction={() => (exams.error ? void exams.refetch() : router.push("/my-exams"))}
      />
    );
  }
  if (only)
    return (
      <View style={{ gap: space[3] }}>
        <Text weight="bold">{only.label}</Text>
        <ExamPapers kind={kind} paper={only} />
      </View>
    );

  const picked = exams.current?.id;
  const papers = [...exams.papers].sort(
    (a, b) => Number(b.id === picked) - Number(a.id === picked),
  );
  return (
    <View style={{ gap: space[2] }}>
      <Text variant="caption" weight="semibold" color={c.textMuted}>
        {t("examsPick")}
      </Text>
      <Rise index={1}>
        <View
          style={{
            borderRadius: radius.card,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
            boxShadow: shadow.sm,
            overflow: "hidden",
          }}
        >
          {kind === "mocks" ? <MockRows papers={papers} /> : <PyqRows papers={papers} />}
        </View>
      </Rise>
    </View>
  );
}

function PyqRows({ papers }: { papers: MyPaper[] }) {
  const { t } = useT();
  const results = useQueries({ queries: papers.map((p) => pyqQuery(p.id)) });
  return papers.map((paper, i) => {
    const years = results[i]?.data;
    const { questions, share } = pyqTotals(years ?? []);
    return (
      <ExamRow
        key={paper.id}
        kind="pyq"
        paper={paper}
        first={i === 0}
        loading={results[i]?.isPending ?? false}
        empty={years?.length === 0}
        detail={
          years === undefined
            ? null
            : years.length === 0
              ? t("pyqNoneYet")
              : `${years.length === 1 ? t("pyqPaperOne") : t("pyqPapersCount", { n: years.length })} · ${
                  questions === 1 ? t("pyqQuestionOne") : t("pyqQuestions", { n: questions })
                }`
        }
        share={share}
      />
    );
  });
}

function MockRows({ papers }: { papers: MyPaper[] }) {
  const { t } = useT();
  const results = useQueries({ queries: papers.map((p) => testsQuery(p.id)) });
  return papers.map((paper, i) => {
    const tests = results[i]?.data;
    const { live, done, best } = sortTests(tests ?? []);
    return (
      <ExamRow
        key={paper.id}
        kind="mocks"
        paper={paper}
        first={i === 0}
        loading={results[i]?.isPending ?? false}
        empty={tests?.length === 0}
        detail={
          tests === undefined
            ? null
            : tests.length === 0
              ? t("mocksNoneYet")
              : [
                  tests.length === 1 ? t("mocksCountOne") : t("mocksCount", { n: tests.length }),
                  done.length && !live.length ? `${t("mocksBest")} ${Math.round(best)}%` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
        }
        badge={live.length ? t("mocksOpenCount", { n: live.length }) : undefined}
      />
    );
  });
}

function ExamRow({
  kind,
  paper,
  first,
  loading,
  empty,
  detail,
  badge,
  share = 0,
}: {
  kind: PapersKind;
  paper: MyPaper;
  first: boolean;
  loading: boolean;
  /** Nothing inside yet: shown quieter, still opens. */
  empty: boolean;
  detail: string | null;
  /** Said in green after the detail, e.g. "2 open now". */
  badge?: string;
  /** How much of it is practised (0–1); drawn once started. */
  share?: number;
}) {
  const { c, space } = useTheme();
  return (
    <PressableScale
      onPress={() => router.push({ pathname: "/exam-papers", params: { kind, paperId: paper.id } })}
      haptics="light"
      scale={0.99}
      accessibilityRole="button"
      accessibilityLabel={[paper.label, badge, detail].filter(Boolean).join(", ")}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        minHeight: 64,
        paddingHorizontal: space[3],
        paddingVertical: space[2] + 2,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: c.border,
      }}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      <View style={{ opacity: empty ? 0.5 : 1 }}>
        <IconTile
          art={kind === "mocks" ? "stopwatch" : "scroll"}
          color={kind === "mocks" ? "violet" : "sky"}
          size={42}
        />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          variant="label"
          weight="bold"
          color={empty ? c.textMuted : undefined}
          numberOfLines={2}
        >
          {paper.label}
        </Text>
        {loading ? (
          <Skeleton width={120} height={12} />
        ) : detail ? (
          <Text variant="caption" color={c.textMuted} numberOfLines={1}>
            {detail}
            {badge ? (
              <Text variant="caption" weight="bold" color={c.correct}>{` · ${badge}`}</Text>
            ) : null}
          </Text>
        ) : null}
        {share > 0 ? (
          <View style={{ marginTop: 3 }}>
            <ProgressBar value={share} height={4} color={share >= 1 ? c.correct : undefined} />
          </View>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
    </PressableScale>
  );
}

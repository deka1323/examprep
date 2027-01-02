import { router, useLocalSearchParams } from "expo-router";

import { PageHeader } from "@/components/page-header.tsx";
import { ExamPapers } from "@/components/tests/exam-list.tsx";
import { Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useMyExams } from "@/lib/exams.ts";

/** One exam's mock tests or previous papers, opened from the list of exams. */
export default function ExamPapersScreen() {
  const { t } = useT();
  const params = useLocalSearchParams<{ kind: string; paperId: string }>();
  const kind = params.kind === "mocks" ? "mocks" : "pyq";
  const exams = useMyExams();
  const paper = exams.papers.find((p) => p.id === params.paperId);
  const section = t(kind === "mocks" ? "testsSegMocks" : "testsSegPyq");
  return (
    <Screen backdrop={kind === "mocks" ? "violet" : "sky"}>
      <PageHeader compact title={paper?.label ?? section} subtitle={paper ? section : undefined} />
      {paper ? (
        <ExamPapers kind={kind} paper={paper} />
      ) : exams.loading ? (
        <Loading />
      ) : (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      )}
    </Screen>
  );
}

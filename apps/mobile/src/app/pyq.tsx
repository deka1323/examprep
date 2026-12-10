import { router } from "expo-router";

import { AdBanner } from "@/components/ad-banner.tsx";
import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { PyqPapers } from "@/components/tests/pyq-papers.tsx";
import { Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useCurrentExam } from "@/lib/exams.ts";

/** Previous years' papers of the exam chosen in the switcher. */
export default function PyqScreen() {
  const { t } = useT();
  const exams = useCurrentExam();
  const paper = exams.current;
  return (
    <Screen backdrop="sky">
      <PageHeader title={t("testsSegPyq")} />
      <Rise index={0}>
        <ExamSwitcher />
      </Rise>
      {exams.loading ? <Loading /> : null}
      {!exams.loading && !paper ? (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      {paper ? <PyqPapers key={paper.id} paperId={paper.id} label={paper.label} /> : null}
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}

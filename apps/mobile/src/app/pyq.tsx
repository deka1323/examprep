import { router } from "expo-router";

import { AdBanner } from "@/components/ad-banner.tsx";
import { ByExam } from "@/components/by-exam.tsx";
import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { PyqPapers } from "@/components/tests/pyq-papers.tsx";
import { Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useCurrentExam } from "@/lib/exams.ts";

/** Previous years' papers of all the student's exams, or the one chosen in the switcher. */
export default function PyqScreen() {
  const { t } = useT();
  const exams = useCurrentExam();
  return (
    <Screen backdrop="sky">
      <PageHeader title={t("testsSegPyq")} />
      <Rise index={0}>
        <ExamSwitcher />
      </Rise>
      {exams.loading ? <Loading /> : null}
      {!exams.loading && exams.scope.length === 0 ? (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      <ByExam papers={exams.scope} all={exams.all}>
        {(paper, heading) => (
          <PyqPapers key={paper.id} paperId={paper.id} label={paper.label} heading={heading} />
        )}
      </ByExam>
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}

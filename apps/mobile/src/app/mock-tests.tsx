import { router } from "expo-router";

import { AdBanner } from "@/components/ad-banner.tsx";
import { ByExam } from "@/components/by-exam.tsx";
import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { MockTests } from "@/components/tests/mock-tests.tsx";
import { Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useCurrentExam } from "@/lib/exams.ts";

/** Mock tests of all the student's exams, or the one chosen in the switcher. */
export default function MockTestsScreen() {
  const { t } = useT();
  const exams = useCurrentExam();
  return (
    <Screen backdrop="violet">
      <PageHeader title={t("testsSegMocks")} />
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
        {(paper, heading) => <MockTests key={paper.id} paperId={paper.id} heading={heading} />}
      </ByExam>
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}

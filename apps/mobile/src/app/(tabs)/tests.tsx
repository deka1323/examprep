import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { Rise, Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { MockTests } from "@/components/tests/mock-tests.tsx";
import { PyqPapers } from "@/components/tests/pyq-papers.tsx";
import { Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { useTheme } from "@/lib/theme.tsx";

type Tab = "mocks" | "pyq";

/**
 * The Tests tab: mock tests and previous years' papers of the current exam under one switch.
 * Home opens each on its own page.
 */
export default function TestsScreen() {
  const { space } = useTheme();
  const { t } = useT();
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? "mocks");
  useEffect(() => {
    if (params.tab) setTab(params.tab);
  }, [params.tab]);
  const exams = useCurrentExam();
  const paper = exams.current;

  return (
    <Screen backdrop={tab === "mocks" ? "violet" : "sky"}>
      <PageHeader title={t("tabTests")} back={false} />
      <Rise index={0} style={{ gap: space[3] }}>
        <ExamSwitcher />
        <Segmented
          options={[
            { value: "mocks", label: t("testsSegMocks") },
            { value: "pyq", label: t("testsSegPyq") },
          ]}
          value={tab}
          onChange={setTab}
        />
      </Rise>
      {exams.loading ? <Loading /> : null}
      {!exams.loading && !paper ? (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      {paper ? (
        tab === "mocks" ? (
          <MockTests key={`m-${paper.id}`} paperId={paper.id} />
        ) : (
          <PyqPapers key={`p-${paper.id}`} paperId={paper.id} label={paper.label} />
        )
      ) : null}
    </Screen>
  );
}

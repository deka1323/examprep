import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ExamList, type PapersKind } from "@/components/tests/exam-list.tsx";
import { Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";

/**
 * The Tests tab: mock tests and previous years' papers under one switch. Each lists the
 * student's exams; an exam opens its papers. Home opens each on its own page.
 */
export default function TestsScreen() {
  const { t } = useT();
  const params = useLocalSearchParams<{ tab?: PapersKind }>();
  const [tab, setTab] = useState<PapersKind>(params.tab ?? "mocks");
  useEffect(() => {
    if (params.tab) setTab(params.tab);
  }, [params.tab]);

  return (
    <Screen backdrop={tab === "mocks" ? "violet" : "sky"}>
      <PageHeader title={t("tabTests")} back={false} />
      <Segmented
        options={[
          { value: "mocks", label: t("testsSegMocks") },
          { value: "pyq", label: t("testsSegPyq") },
        ]}
        value={tab}
        onChange={setTab}
      />
      <ExamList key={tab} kind={tab} />
    </Screen>
  );
}

import { AdBanner } from "@/components/ad-banner.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ExamList } from "@/components/tests/exam-list.tsx";
import { Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";

/** Previous years' papers: choose an exam, then a paper. */
export default function PyqScreen() {
  const { t } = useT();
  return (
    <Screen backdrop="sky">
      <PageHeader compact title={t("testsSegPyq")} />
      <ExamList kind="pyq" />
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}

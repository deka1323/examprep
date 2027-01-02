import { AdBanner } from "@/components/ad-banner.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ExamList } from "@/components/tests/exam-list.tsx";
import { Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";

/** Mock tests: choose an exam, then a test. */
export default function MockTestsScreen() {
  const { t } = useT();
  return (
    <Screen backdrop="violet">
      <PageHeader compact title={t("testsSegMocks")} />
      <ExamList kind="mocks" />
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}

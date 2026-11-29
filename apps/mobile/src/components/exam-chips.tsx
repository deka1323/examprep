import { ScrollView } from "react-native";

import { useT } from "@/i18n/index.ts";
import type { MyPaper } from "@/lib/exams.ts";
import { useTheme } from "@/lib/theme.tsx";

import { Chip } from "./ui.tsx";

/** One tap to narrow a screen to one of the student's exams; null = all of them. */
export function ExamChips({
  papers,
  value,
  onChange,
  allLabel,
}: {
  papers: MyPaper[];
  value: string | null;
  onChange: (paperId: string | null) => void;
  allLabel?: string;
}) {
  const { space } = useTheme();
  const { t } = useT();
  if (papers.length < 2) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: space[2], paddingVertical: space[1] }}
    >
      <Chip
        label={allLabel ?? t("feedForYou")}
        selected={value === null}
        onPress={() => onChange(null)}
      />
      {papers.map((paper) => (
        <Chip
          key={paper.id}
          label={paper.label}
          selected={value === paper.id}
          onPress={() => onChange(paper.id)}
        />
      ))}
    </ScrollView>
  );
}

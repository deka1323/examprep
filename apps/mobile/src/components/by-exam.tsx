import type { ReactNode } from "react";
import { View } from "react-native";

import type { MyPaper } from "@/lib/exams.ts";
import { useTheme } from "@/lib/theme.tsx";

/**
 * Lists that belong to one exam (mock tests, previous papers), for the exams in view: the
 * chosen exam's list, or every exam's one after another while showing all exams (each list's
 * banner then carries its exam's name: `heading`).
 */
export function ByExam({
  papers,
  all,
  children,
}: {
  papers: MyPaper[];
  all: boolean;
  children: (paper: MyPaper, heading: string | undefined) => ReactNode;
}) {
  const { space } = useTheme();
  if (!all) return <>{papers[0] ? children(papers[0], undefined) : null}</>;
  return (
    <View style={{ gap: space[6] }}>
      {papers.map((paper) => (
        <View key={paper.id}>{children(paper, paper.label)}</View>
      ))}
    </View>
  );
}

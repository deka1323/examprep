import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { IconTile } from "@/components/feature-tile.tsx";
import { Rise } from "@/components/motion.tsx";
import { QuestionView, textsFor } from "@/components/question-view.tsx";
import { Card, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { plainText } from "@/lib/plain-text.ts";
import { useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Question } from "@/lib/types.ts";

/** A question already answered, with the student's last answer. */
export interface ReviewItem {
  question: Question;
  selected: number | null;
  correct: boolean | null;
  guessed?: boolean;
}

/**
 * Answered questions as a list: a tap opens one with the student's answer, the key and the
 * explanation. `listKey` resets what is open when the list changes (a new filter).
 */
export function ReviewList({
  items,
  listKey,
  empty,
  startIndex = 1,
}: {
  items: ReviewItem[];
  listKey: string;
  empty: { text: string; done?: boolean };
  startIndex?: number;
}) {
  const { c, space } = useTheme();
  const { t } = useT();
  const settings = useSettings();
  const [open, setOpen] = useState<string | null>(null);

  if (items.length === 0) {
    return (
      <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[8] }}>
        <IconTile art={empty.done ? "check" : "bulb"} color="teal" size={72} />
        <Text color={c.textMuted} style={{ textAlign: "center" }}>
          {empty.text}
        </Text>
      </View>
    );
  }

  return (
    <>
      {items.map((item, index) => {
        const q = item.question;
        const status = item.correct === null ? "skip" : item.correct ? "right" : "wrong";
        const icon = {
          right: "checkmark-circle",
          wrong: "close-circle",
          skip: "remove-circle",
        } as const;
        const color = { right: c.correct, wrong: c.wrong, skip: c.textMuted }[status];
        const expanded = open === q.id;
        return (
          <Rise key={`${listKey}-${q.id}`} index={Math.min(index, 8) + startIndex}>
            <Card style={{ padding: 0, gap: 0 }}>
              <Pressable
                onPress={() => setOpen(expanded ? null : q.id)}
                style={{ padding: space[4] }}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
              >
                <Row style={{ alignItems: "flex-start" }}>
                  <Ionicons name={icon[status]} size={22} color={color} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={expanded ? undefined : 2}>
                      {`${index + 1}. ${plainText(textsFor(q, settings.questionLanguage, false)[0]?.stem ?? "")}`}
                    </Text>
                    {item.guessed ? (
                      <Text variant="caption" color={c.caution}>
                        {t("reviseGuessed")}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={expanded ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={c.textMuted}
                  />
                </Row>
              </Pressable>
              {expanded ? (
                <View style={{ padding: space[4], paddingTop: 0 }}>
                  <QuestionView
                    question={q}
                    lang={settings.questionLanguage}
                    bilingual={settings.showBilingual}
                    selected={item.selected}
                    revealed
                    onSelect={() => undefined}
                  />
                </View>
              ) : null}
            </Card>
          </Rise>
        );
      })}
    </>
  );
}

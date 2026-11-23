import { Text as RNText, View } from "react-native";

import { fontFamily, useTheme, type TextStyleName } from "@/lib/theme.tsx";

import { Text } from "./ui.tsx";

/**
 * The question text format: a small Markdown subset (paragraphs, line breaks, **bold**, lists)
 * plus maths written as $…$. Maths is shown as plain text in a quiet monospace style until the
 * server's pre-rendered SVGs are delivered with questions.
 */
export function RichText({
  text,
  variant,
  weight = "regular",
  color,
}: {
  text: string;
  variant: TextStyleName;
  weight?: "regular" | "medium" | "semibold";
  color?: string;
}) {
  const { space } = useTheme();
  const paragraphs = text.trim().split(/\n{2,}/);
  return (
    <View style={{ gap: space[2] }}>
      {paragraphs.map((paragraph, index) => (
        <Text key={index} variant={variant} weight={weight} color={color}>
          {inline(paragraph)}
        </Text>
      ))}
    </View>
  );
}

const BENGALI = /[\u0980-\u09FF]/;

function inline(paragraph: string) {
  // **bold** and $maths$ inside a paragraph (nested spans inherit the paragraph's size).
  const parts = paragraph.split(/(\*\*[^*]+\*\*|\$[^$]+\$)/g).filter(Boolean);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      const text = part.slice(2, -2);
      const family = fontFamily[BENGALI.test(text) ? "as" : "en"].bold;
      return (
        <RNText key={index} style={{ fontFamily: family }}>
          {text}
        </RNText>
      );
    }
    if (part.startsWith("$") && part.endsWith("$")) {
      return (
        <RNText key={index} style={{ fontFamily: "monospace" }}>
          {part.slice(1, -1)}
        </RNText>
      );
    }
    return part;
  });
}

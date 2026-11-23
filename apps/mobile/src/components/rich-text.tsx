import { ScrollView, Text as RNText, View } from "react-native";
import { SvgXml } from "react-native-svg";

import type { MathMap } from "@/lib/types.ts";
import { fontFamily, useTheme, type TextStyleName } from "@/lib/theme.tsx";

import { Text } from "./ui.tsx";

/**
 * The question text format: a small Markdown subset (paragraphs, line breaks, **bold**) plus maths
 * as $…$ (inline) and $$…$$ (on its own line). Maths arrives from the server already drawn as SVG
 * (no maths engine on the phone); it follows the reading size and the theme's text colour. If an
 * expression has no drawing, its TeX is shown as typed.
 */
export function RichText({
  text,
  variant,
  weight = "regular",
  color,
  math,
}: {
  text: string;
  variant: TextStyleName;
  weight?: "regular" | "medium" | "semibold";
  color?: string;
  math?: MathMap | null;
}) {
  const theme = useTheme();
  const { fontSize } = theme.type(variant);
  const ink = color ?? theme.c.text;
  const blocks = text
    .trim()
    .split(/\n{2,}|(\$\$[^$]+?\$\$)/)
    .filter((block): block is string => Boolean(block?.trim()));
  return (
    <View style={{ gap: theme.space[2] }}>
      {blocks.map((block, index) => {
        const display = /^\$\$([^$]+?)\$\$$/.exec(block.trim());
        if (display) {
          const tex = display[1]!.trim();
          const drawn = math?.[`D:${tex}`];
          if (drawn) {
            const ex = exPixels(fontSize);
            return (
              <ScrollView
                key={index}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
              >
                <SvgXml
                  xml={drawn.svg}
                  width={drawn.widthEx * ex}
                  height={drawn.heightEx * ex}
                  color={ink}
                  accessibilityLabel={tex}
                />
              </ScrollView>
            );
          }
        }
        return (
          <Text key={index} variant={variant} weight={weight} color={ink}>
            {inline(block, math, fontSize, ink)}
          </Text>
        );
      })}
    </View>
  );
}

const BENGALI = /[ঀ-৿]/;

/**
 * Pixels per ex. MathJax sizes in ex of the surrounding text (about half the font size); maths
 * is drawn a little larger than that, because small fractions are hard to read on a phone.
 */
const exPixels = (fontSize: number) => fontSize * 0.62;

function inline(
  paragraph: string,
  math: MathMap | null | undefined,
  fontSize: number,
  ink: string,
) {
  const parts = paragraph.split(/(\*\*[^*]+\*\*|\$\$[^$]+?\$\$|\$[^$\n]+?\$)/g).filter(Boolean);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      const text = part.slice(2, -2);
      return (
        <RNText
          key={index}
          style={{ fontFamily: fontFamily[BENGALI.test(text) ? "as" : "en"].bold }}
        >
          {text}
        </RNText>
      );
    }
    const isMath = part.length > 2 && part.startsWith("$") && part.endsWith("$");
    if (isMath) {
      const display = part.startsWith("$$");
      const tex = part.slice(display ? 2 : 1, display ? -2 : -1).trim();
      const drawn = math?.[`${display ? "D" : "I"}:${tex}`];
      if (drawn) {
        const ex = exPixels(fontSize);
        // Inline views sit on the text baseline; MathJax's vertical-align moves the drawing so
        // its own baseline lines up (fractions hang below, exponents rise).
        return (
          <View
            key={index}
            style={{ transform: [{ translateY: -drawn.verticalAlignEx * ex * 0.5 }] }}
          >
            <SvgXml
              xml={drawn.svg}
              width={drawn.widthEx * ex}
              height={drawn.heightEx * ex}
              color={ink}
              accessibilityLabel={tex}
            />
          </View>
        );
      }
      return (
        <RNText key={index} style={{ fontFamily: "monospace" }}>
          {tex}
        </RNText>
      );
    }
    return part;
  });
}

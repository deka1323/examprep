import {
  categories,
  categoryFor,
  colors,
  gradients,
  motion,
  onHero,
  radius,
  shadows,
  spacing,
  typography,
  type CategoryColor,
  type CategoryName,
  type ThemeColors,
  type ThemeGradients,
  type ThemeName,
} from "@examprep/ui-tokens";
import { useColorScheme } from "react-native";

import { useSettings } from "./settings.ts";

export type TextStyleName = keyof typeof typography;

export interface Theme {
  name: ThemeName;
  c: ThemeColors;
  /** Two-stop gradients (hero, warm, progress) and the text colour on hero. */
  gradient: ThemeGradients;
  onHero: string;
  /** Box-shadow strings: sm for cards, md for raised, lg for sheets, glow for primary buttons. */
  shadow: (typeof shadows)[ThemeName];
  /** A stable category colour for a subject, topic or exam key. */
  category: (key: string) => CategoryColor;
  /** The category colours by name, for fixed uses (the daily quiz is always amber). */
  palette: Record<CategoryName, CategoryColor>;
  motion: typeof motion;
  space: typeof spacing;
  radius: typeof radius;
  /** Font size and line height for a style; reading styles follow the A− / A+ scale. */
  type: (style: TextStyleName, reading?: boolean) => { fontSize: number; lineHeight: number };
  fontScale: number;
}

const READING: TextStyleName[] = ["questionStem", "option", "explanation"];

/** The active theme: the student's choice (light, dark, sepia) or the phone's setting. */
export function useTheme(): Theme {
  const system = useColorScheme();
  const choice = useSettings((s) => s.theme);
  const fontScale = useSettings((s) => s.fontScale);
  const name: ThemeName =
    choice === "SYSTEM"
      ? system === "dark"
        ? "dark"
        : "light"
      : (choice.toLowerCase() as ThemeName);
  return {
    name,
    c: colors[name],
    gradient: gradients[name],
    onHero: onHero[name],
    shadow: shadows[name],
    category: (key) => categories[name][categoryFor(key)],
    palette: categories[name],
    motion,
    space: spacing,
    radius,
    fontScale,
    type: (style, reading = READING.includes(style)) => {
      const t = typography[style];
      const scale = reading ? fontScale : 1;
      return { fontSize: Math.round(t.size * scale), lineHeight: Math.round(t.lineHeight * scale) };
    },
  };
}

/** Font families: Assamese text needs Noto Sans Bengali (ৰ, ৱ and conjuncts). */
export const fontFamily = {
  as: {
    regular: "NotoSansBengali_400Regular",
    medium: "NotoSansBengali_500Medium",
    semibold: "NotoSansBengali_600SemiBold",
    bold: "NotoSansBengali_700Bold",
  },
  en: {
    regular: "Inter_400Regular",
    medium: "Inter_500Medium",
    semibold: "Inter_600SemiBold",
    bold: "Inter_700Bold",
  },
} as const;

export type Weight = keyof (typeof fontFamily)["en"];

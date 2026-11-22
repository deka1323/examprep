// Design tokens shared by the Android app, admin panel, public website and share cards, so the
// look is identical everywhere. Platform code maps these to NativeWind / Tailwind / Satori.
//
// Colours are provisional until the brand is chosen; the contrast test (index.test.ts) keeps
// every text/background pair at WCAG AA whatever values end up here.

export const themeNames = ["light", "dark", "sepia"] as const;
export type ThemeName = (typeof themeNames)[number];

export interface ThemeColors {
  /** Screen background. */
  background: string;
  /** Cards, option tiles, sheets. */
  surface: string;
  /** Selected option, pressed states, chips. */
  surfaceMuted: string;
  text: string;
  textMuted: string;
  border: string;
  /** The one brand accent: primary buttons, links, progress. */
  accent: string;
  /** Text and icons placed on the accent colour. */
  onAccent: string;
  /** Correct / wrong / caution always come with an icon too, never colour alone. */
  correct: string;
  correctSurface: string;
  wrong: string;
  wrongSurface: string;
  caution: string;
  cautionSurface: string;
  focusRing: string;
}

export const colors: Record<ThemeName, ThemeColors> = {
  light: {
    background: "#FAF9F6",
    surface: "#FFFFFF",
    surfaceMuted: "#F1EFEA",
    text: "#1C1B19",
    textMuted: "#5C5850",
    border: "#E2DED6",
    accent: "#2A4FC4",
    onAccent: "#FFFFFF",
    correct: "#17683B",
    correctSurface: "#E5F4EB",
    wrong: "#B0251A",
    wrongSurface: "#FCEBE9",
    caution: "#8A5200",
    cautionSurface: "#FFF3DE",
    focusRing: "#2A4FC4",
  },
  dark: {
    background: "#111318",
    surface: "#1A1D24",
    surfaceMuted: "#262A34",
    text: "#ECEDEF",
    textMuted: "#A7ACB7",
    border: "#30353F",
    accent: "#8FA8FF",
    onAccent: "#0B1020",
    correct: "#6BD69A",
    correctSurface: "#12301F",
    wrong: "#FF968C",
    wrongSurface: "#3A1714",
    caution: "#FFC86E",
    cautionSurface: "#33260C",
    focusRing: "#8FA8FF",
  },
  sepia: {
    background: "#F4ECD9",
    surface: "#FBF6E9",
    surfaceMuted: "#EADFC6",
    text: "#36291A",
    textMuted: "#62513A",
    border: "#D9C9A6",
    accent: "#2A4FC4",
    onAccent: "#FFFFFF",
    correct: "#1F6338",
    correctSurface: "#E3EED9",
    wrong: "#A3261C",
    wrongSurface: "#F7E2D6",
    caution: "#7E4C00",
    cautionSurface: "#F8E6C2",
    focusRing: "#2A4FC4",
  },
};

export const fonts = {
  /** Assamese script (covers ৰ, ৱ and all conjuncts). Bundled with the app. */
  assamese: "Noto Sans Bengali",
  latin: "Inter",
} as const;

/** Type scale in sp (Android) / px (web) at reading scale 1.0. */
export const typography = {
  display: { size: 28, lineHeight: 36, weight: "700" },
  title: { size: 22, lineHeight: 30, weight: "700" },
  heading: { size: 18, lineHeight: 26, weight: "600" },
  /** The question stem: the most important text in the product. */
  questionStem: { size: 18, lineHeight: 29, weight: "500" },
  option: { size: 17, lineHeight: 26, weight: "400" },
  explanation: { size: 16, lineHeight: 26, weight: "400" },
  body: { size: 16, lineHeight: 24, weight: "400" },
  label: { size: 14, lineHeight: 20, weight: "600" },
  caption: { size: 13, lineHeight: 18, weight: "400" },
} as const;

/** The student's A− / A+ control. Same bounds as the database CHECK constraint. */
export const readingScale = { min: 0.8, max: 2.0, step: 0.1, default: 1.0 } as const;

/** 4-point base, laid out on an 8-point grid. */
export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;

export const radius = { sm: 8, md: 12, card: 16, sheet: 24, pill: 999 } as const;

/** Minimum touch target, and the option card's minimum height. */
export const touch = { minTarget: 48, optionMinHeight: 56 } as const;

export const motion = {
  /** Durations in ms; all motion is skipped when the system asks for reduced motion. */
  fast: 150,
  normal: 200,
  slow: 250,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
} as const;

/** WCAG relative luminance of a #RRGGBB colour. */
export function luminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match?.[1]) throw new Error(`Not a #RRGGBB colour: ${hex}`);
  const value = Number.parseInt(match[1], 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = channels as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

export { themeCss } from "./css.ts";

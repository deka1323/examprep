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
  /** The brand accent: primary buttons, links, progress. */
  accent: string;
  /** Text and icons placed on the accent colour. */
  onAccent: string;
  /** A tinted surface for selected chips, icon badges and soft highlights. */
  accentSoft: string;
  /** Text and icons on accentSoft. */
  onAccentSoft: string;
  /** The warm second colour: streaks, XP, rewards, "new" badges. Decorative fills only. */
  highlight: string;
  /** Text and icons placed on the highlight colour. */
  onHighlight: string;
  /** A tinted surface for streak and reward chips. */
  highlightSoft: string;
  /** Text and icons on highlightSoft. */
  onHighlightSoft: string;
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
    background: "#F5F6FA",
    surface: "#FFFFFF",
    surfaceMuted: "#EEF0F6",
    text: "#14161F",
    textMuted: "#545A6B",
    border: "#E4E7EF",
    accent: "#3B45D1",
    onAccent: "#FFFFFF",
    accentSoft: "#E8EAFF",
    onAccentSoft: "#2F38B0",
    highlight: "#FF9F1C",
    onHighlight: "#2A1600",
    highlightSoft: "#FFF1DC",
    onHighlightSoft: "#8A4B00",
    correct: "#17683B",
    correctSurface: "#E5F4EB",
    wrong: "#B0251A",
    wrongSurface: "#FCEBE9",
    caution: "#8A5200",
    cautionSurface: "#FFF3DE",
    focusRing: "#3B45D1",
  },
  dark: {
    background: "#0D0F15",
    surface: "#171A23",
    surfaceMuted: "#222634",
    text: "#EEEFF3",
    textMuted: "#A6ABBA",
    border: "#2A2F3D",
    accent: "#949EFF",
    onAccent: "#0B0F24",
    accentSoft: "#232A55",
    onAccentSoft: "#C3C9FF",
    highlight: "#FFB547",
    onHighlight: "#2A1600",
    highlightSoft: "#3A2A10",
    onHighlightSoft: "#FFD089",
    correct: "#6BD69A",
    correctSurface: "#12301F",
    wrong: "#FF968C",
    wrongSurface: "#3A1714",
    caution: "#FFC86E",
    cautionSurface: "#33260C",
    focusRing: "#949EFF",
  },
  sepia: {
    background: "#F4ECD9",
    surface: "#FBF6E9",
    surfaceMuted: "#EADFC6",
    text: "#36291A",
    textMuted: "#62513A",
    border: "#D9C9A6",
    accent: "#3443C2",
    onAccent: "#FFFFFF",
    accentSoft: "#E3E1F2",
    onAccentSoft: "#2C389F",
    highlight: "#E8890C",
    onHighlight: "#2A1600",
    highlightSoft: "#F6E2BC",
    onHighlightSoft: "#7A4300",
    correct: "#1F6338",
    correctSurface: "#E3EED9",
    wrong: "#A3261C",
    wrongSurface: "#F7E2D6",
    caution: "#7E4C00",
    cautionSurface: "#F8E6C2",
    focusRing: "#3443C2",
  },
};

/**
 * Two-stop gradients for hero cards, primary buttons and progress fills. White text sits on `hero`
 * and `fit`, so both stops of each keep 4.5:1 against it (see the test).
 */
export interface ThemeGradients {
  /** Hero cards and the primary button. */
  hero: readonly [string, string];
  /** Streaks and rewards. */
  warm: readonly [string, string];
  /** Progress fills (no text on it). */
  progress: readonly [string, string];
  /** Fitness: the start-a-run button and fitness heroes (onHero text on it). */
  fit: readonly [string, string];
}

export const gradients: Record<ThemeName, ThemeGradients> = {
  light: {
    hero: ["#3B45D1", "#6A3BD6"],
    warm: ["#FF7A1A", "#FFB21C"],
    progress: ["#4C5BF0", "#8B5CF6"],
    fit: ["#17683B", "#0B6B61"],
  },
  dark: {
    hero: ["#3640C4", "#6234C9"],
    warm: ["#E86A12", "#F0A015"],
    progress: ["#7C88FF", "#B08CFF"],
    fit: ["#156036", "#0A5F56"],
  },
  sepia: {
    hero: ["#3443C2", "#5E36BE"],
    warm: ["#E2700F", "#EFA21A"],
    progress: ["#3F4FD0", "#7A4FD8"],
    fit: ["#1F6338", "#0A5F56"],
  },
};

/** Text placed on the hero gradient, per theme. */
export const onHero: Record<ThemeName, string> = {
  light: "#FFFFFF",
  dark: "#FFFFFF",
  sepia: "#FFFFFF",
};

/**
 * Soft, layered shadows as CSS box-shadow strings (React Native 0.76+ and the web both read
 * them). Dark mode relies on surface steps and borders instead, so its shadows are near-invisible.
 */
export const shadows: Record<ThemeName, { sm: string; md: string; lg: string; glow: string }> = {
  light: {
    sm: "0px 1px 2px rgba(20, 24, 48, 0.06), 0px 1px 3px rgba(20, 24, 48, 0.06)",
    md: "0px 2px 4px rgba(20, 24, 48, 0.04), 0px 8px 24px rgba(20, 24, 48, 0.08)",
    lg: "0px 4px 8px rgba(20, 24, 48, 0.06), 0px 16px 40px rgba(20, 24, 48, 0.12)",
    glow: "0px 6px 20px rgba(59, 69, 209, 0.35)",
  },
  dark: {
    sm: "0px 1px 2px rgba(0, 0, 0, 0.3)",
    md: "0px 4px 16px rgba(0, 0, 0, 0.35)",
    lg: "0px 12px 32px rgba(0, 0, 0, 0.45)",
    glow: "0px 6px 20px rgba(124, 136, 255, 0.25)",
  },
  sepia: {
    sm: "0px 1px 2px rgba(70, 50, 20, 0.08), 0px 1px 3px rgba(70, 50, 20, 0.06)",
    md: "0px 2px 4px rgba(70, 50, 20, 0.05), 0px 8px 24px rgba(70, 50, 20, 0.10)",
    lg: "0px 4px 8px rgba(70, 50, 20, 0.07), 0px 16px 40px rgba(70, 50, 20, 0.14)",
    glow: "0px 6px 20px rgba(52, 67, 194, 0.30)",
  },
};

/**
 * Category colours for subjects, topics and exams: a tinted surface with readable text on it.
 * Pick one with `categoryColor(key)` so the same subject always gets the same colour.
 */
export interface CategoryColor {
  /** Solid fill for rings, bars and icon backgrounds (no text on it). */
  solid: string;
  /** Tinted surface for tiles and chips. */
  soft: string;
  /** Text and icons on `soft`. */
  onSoft: string;
}

export const categoryNames = [
  "indigo",
  "teal",
  "orange",
  "pink",
  "green",
  "violet",
  "sky",
  "amber",
] as const;
export type CategoryName = (typeof categoryNames)[number];

export const categories: Record<ThemeName, Record<CategoryName, CategoryColor>> = {
  light: {
    indigo: { solid: "#4C5BF0", soft: "#ECEEFF", onSoft: "#2F38B0" },
    teal: { solid: "#14B8A6", soft: "#E0F7F4", onSoft: "#0B6B61" },
    orange: { solid: "#F97316", soft: "#FFEEE2", onSoft: "#A3410A" },
    pink: { solid: "#EC4899", soft: "#FDE8F2", onSoft: "#A3195D" },
    green: { solid: "#22A55B", soft: "#E3F5EA", onSoft: "#17683B" },
    violet: { solid: "#8B5CF6", soft: "#F0EAFF", onSoft: "#5B2FC2" },
    sky: { solid: "#0EA5E9", soft: "#E1F4FD", onSoft: "#0A6394" },
    amber: { solid: "#F5A60B", soft: "#FFF3D6", onSoft: "#8A5200" },
  },
  dark: {
    indigo: { solid: "#7C88FF", soft: "#20264D", onSoft: "#C3C9FF" },
    teal: { solid: "#2DD4BF", soft: "#0F302C", onSoft: "#8EEBDF" },
    orange: { solid: "#FB923C", soft: "#3A2112", onSoft: "#FFC49A" },
    pink: { solid: "#F472B6", soft: "#3B1529", onSoft: "#FFB3D9" },
    green: { solid: "#4ADE80", soft: "#12301F", onSoft: "#A3EDBE" },
    violet: { solid: "#A78BFA", soft: "#2A1E4D", onSoft: "#D4C6FF" },
    sky: { solid: "#38BDF8", soft: "#0F2A3A", onSoft: "#9EDCFA" },
    amber: { solid: "#FBBF24", soft: "#33260C", onSoft: "#FFD98A" },
  },
  sepia: {
    indigo: { solid: "#4552D6", soft: "#E6E2F0", onSoft: "#2C389F" },
    teal: { solid: "#0F9E8F", soft: "#DCEBDF", onSoft: "#0A5F56" },
    orange: { solid: "#E0661A", soft: "#F6DFC6", onSoft: "#8E3A0B" },
    pink: { solid: "#D63F86", soft: "#F4DCD6", onSoft: "#8E1F52" },
    green: { solid: "#2B8C4E", soft: "#E1EBCF", onSoft: "#1F6338" },
    violet: { solid: "#7A50DD", soft: "#E8DFEA", onSoft: "#4E2AA8" },
    sky: { solid: "#1A8CC4", soft: "#DCE7E3", onSoft: "#0B5A82" },
    amber: { solid: "#D99000", soft: "#F6E3B8", onSoft: "#7E4C00" },
  },
};

/** A stable category colour for any key (a subject or topic id or name). */
export function categoryFor(key: string): CategoryName {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return categoryNames[hash % categoryNames.length]!;
}

export const fonts = {
  /** Assamese script (covers ৰ, ৱ and all conjuncts). Bundled with the app. */
  assamese: "Noto Sans Bengali",
  latin: "Inter",
} as const;

/** Type scale in sp (Android) / px (web) at reading scale 1.0. */
export const typography = {
  display: { size: 30, lineHeight: 38, weight: "700" },
  title: { size: 23, lineHeight: 30, weight: "700" },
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

export const radius = { sm: 8, md: 14, lg: 18, card: 20, sheet: 28, pill: 999 } as const;

/** Minimum touch target, and the option card's minimum height. */
export const touch = { minTarget: 48, optionMinHeight: 56 } as const;

export const motion = {
  /** Durations in ms; all motion is skipped when the system asks for reduced motion. */
  fast: 150,
  normal: 200,
  slow: 250,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
  /** Press feedback: how far a tappable shrinks, and the spring that brings it back. */
  pressScale: 0.97,
  spring: { damping: 18, stiffness: 320, mass: 0.6 },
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

const TEX_SYMBOLS: Record<string, string> = {
  times: "×",
  div: "÷",
  cdot: "·",
  pm: "±",
  le: "≤",
  ge: "≥",
  ne: "≠",
  circ: "°",
  pi: "π",
  angle: "∠",
};

/** One-line previews (lists, notifications) can't draw SVG: maths as readable plain text. */
export function plainText(text: string): string {
  return text
    .replace(/\$\$?([^$]+?)\$\$?/g, (_, tex: string) =>
      tex
        .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "$1/$2")
        .replace(/\\sqrt\{([^}]*)\}/g, "√$1")
        .replace(/\^\\circ/g, "°")
        .replace(/\\([a-zA-Z]+)/g, (__, name: string) => TEX_SYMBOLS[name] ?? name)
        .replace(/[{}]/g, "")
        .trim(),
    )
    .replace(/\*\*/g, "");
}

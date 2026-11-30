import { colors, gradients, radius, shadows, type ThemeColors, type ThemeName } from "./index.ts";

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

function declarations(theme: ThemeColors): string {
  return Object.entries(theme)
    .map(([name, value]) => `--ep-${kebab(name)}: ${value};`)
    .join(" ");
}

function depth(name: ThemeName): string {
  const g = Object.entries(gradients[name]).map(
    ([key, [from, to]]) => `--ep-gradient-${key}: linear-gradient(135deg, ${from}, ${to});`,
  );
  const s = Object.entries(shadows[name]).map(([key, value]) => `--ep-shadow-${key}: ${value};`);
  return [...g, ...s].join(" ");
}

/**
 * CSS custom properties for the web apps (admin, website): the light theme on :root, dark under
 * prefers-color-scheme, and any element can pick a theme with data-theme="light|dark|sepia". Generated from
 * the tokens, so web colours can never drift from the app's.
 */
export function themeCss(): string {
  const themed = (name: ThemeName) => `${declarations(colors[name])} ${depth(name)}`;
  const radii = Object.entries(radius)
    .map(([name, value]) => `--ep-radius-${name}: ${value}px;`)
    .join(" ");
  return [
    `:root { ${themed("light")} ${radii} color-scheme: light; }`,
    `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]):not([data-theme="sepia"]) { ${themed("dark")} color-scheme: dark; } }`,
    // On any element, so a subtree (e.g. a phone preview) can use its own theme.
    `[data-theme="light"] { ${themed("light")} color-scheme: light; }`,
    `[data-theme="dark"] { ${themed("dark")} color-scheme: dark; }`,
    `[data-theme="sepia"] { ${themed("sepia")} color-scheme: light; }`,
  ].join("\n");
}

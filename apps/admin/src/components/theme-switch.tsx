"use client";

import { Monitor, Moon, ScrollText, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

const themes = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "sepia", label: "Sepia", Icon: ScrollText },
] as const;

type Theme = (typeof themes)[number]["value"];

function read(): Theme {
  try {
    return (localStorage.getItem("admin-theme") as Theme | null) ?? "system";
  } catch {
    return "system";
  }
}

const listeners = new Set<() => void>();

function apply(theme: Theme) {
  try {
    localStorage.setItem("admin-theme", theme);
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  listeners.forEach((listener) => listener());
}

export function ThemeSwitch() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => "system" as Theme,
  );
  return (
    <div
      className="flex gap-1 rounded-lg bg-surface-muted p-1"
      role="radiogroup"
      aria-label="Theme"
    >
      {themes.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          title={label}
          onClick={() => apply(value)}
          className={`flex h-7 flex-1 items-center justify-center rounded-md ${current === value ? "bg-surface shadow-sm" : "text-text-muted hover:text-text"}`}
        >
          <Icon size={14} aria-hidden />
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}

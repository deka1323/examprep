/**
 * Building blocks for briefing first, then detail: a strip of key numbers at the top of a page,
 * tabs inside detail views, label–value lists, and progress bars.
 */
import { useState, type ComponentType, type ReactNode } from "react";

import { cx } from "./ui";

type Tone = "neutral" | "good" | "warn" | "bad" | "accent";

const toneText: Record<Tone, string> = {
  neutral: "text-text",
  good: "text-correct",
  warn: "text-caution",
  bad: "text-wrong",
  accent: "text-accent",
};

const toneTint: Record<Tone, string> = {
  neutral: "bg-surface-muted text-text-muted",
  good: "bg-correct-surface text-correct",
  warn: "bg-caution-surface text-caution",
  bad: "bg-wrong-surface text-wrong",
  accent: "bg-accent-soft text-on-accent-soft",
};

export interface StatItem {
  label: string;
  value: ReactNode;
  /** One short line under the number. */
  hint?: ReactNode;
  tone?: Tone;
  /** An icon on a tinted square beside the label. */
  Icon?: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  /** Makes the stat a filter shortcut (e.g. "3 drafts" shows the drafts). */
  onClick?: () => void;
  active?: boolean;
}

/** The page's briefing: a row of key numbers. */
export function StatStrip({ items }: { items: StatItem[] }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
      {items.map((item) => {
        const body = (
          <>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold tracking-wide text-text-muted uppercase">
                {item.label}
              </p>
              {item.Icon ? (
                <span
                  className={cx(
                    "grid size-7 shrink-0 place-items-center rounded-md",
                    toneTint[item.tone ?? "accent"],
                  )}
                >
                  <item.Icon size={15} aria-hidden />
                </span>
              ) : null}
            </div>
            <p
              className={cx(
                "mt-1 text-2xl font-bold tabular-nums",
                toneText[item.tone ?? "neutral"],
              )}
            >
              {item.value}
            </p>
            {item.hint ? <p className="mt-0.5 text-xs text-text-muted">{item.hint}</p> : null}
          </>
        );
        const base = "rounded-card border bg-surface px-4 py-3 text-left shadow-card";
        return item.onClick ? (
          <button
            key={item.label}
            type="button"
            onClick={item.onClick}
            aria-pressed={item.active}
            className={cx(
              base,
              "transition-colors hover:bg-surface-muted/60",
              item.active ? "border-accent ring-1 ring-accent" : "border-border",
            )}
          >
            {body}
          </button>
        ) : (
          <div key={item.label} className={cx(base, "border-border")}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/** Tabs for switching views inside a page or a modal. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: Array<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div
      className="mb-4 flex gap-1 overflow-x-auto border-b border-border"
      role="tablist"
      aria-label={label}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === value}
          onClick={() => onChange(tab.id)}
          className={cx(
            "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-semibold whitespace-nowrap",
            tab.id === value
              ? "border-accent text-text"
              : "border-transparent text-text-muted hover:text-text",
          )}
        >
          {tab.label}
          {tab.count !== undefined ? (
            <span className="ml-1.5 rounded-full bg-surface-muted px-1.5 text-xs text-text-muted tabular-nums">
              {tab.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** Label–value pairs in a responsive grid. */
export function Details({
  items,
  columns = 3,
}: {
  items: Array<{ label: string; value: ReactNode; wide?: boolean }>;
  columns?: 2 | 3 | 4;
}) {
  return (
    <dl
      className={cx(
        "grid gap-x-6 gap-y-3 sm:grid-cols-2",
        columns === 3 && "lg:grid-cols-3",
        columns === 4 && "lg:grid-cols-4",
      )}
    >
      {items.map((item) => (
        <div key={item.label} className={cx(item.wide && "sm:col-span-full")}>
          <dt className="text-xs font-semibold tracking-wide text-text-muted uppercase">
            {item.label}
          </dt>
          <dd className="mt-0.5 text-sm">{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A labelled bar, e.g. questions in the bank against the target. */
export function Progress({
  value,
  max,
  tone,
  showText = true,
}: {
  value: number;
  max: number;
  tone?: Tone;
  showText?: boolean;
}) {
  const share = max > 0 ? Math.min(value / max, 1) : 0;
  const auto: Tone = share >= 1 ? "good" : share >= 0.5 ? "accent" : share > 0 ? "warn" : "bad";
  const bar = {
    neutral: "bg-text-muted",
    good: "bg-correct",
    warn: "bg-caution",
    bad: "bg-wrong",
    accent: "bg-accent",
  }[tone ?? auto];
  return (
    <div className="flex min-w-28 items-center gap-2">
      <div
        className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
      >
        <div className={cx("h-full rounded-full", bar)} style={{ width: `${share * 100}%` }} />
      </div>
      {showText ? (
        <span className="w-10 text-right text-xs text-text-muted tabular-nums">
          {Math.round(share * 100)}%
        </span>
      ) : null}
    </div>
  );
}

/** A titled block inside a page or modal. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("mb-6 last:mb-0", className)}>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="font-semibold">{title}</h3>
          {description ? <p className="text-sm text-text-muted">{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** The time the component first rendered: stable across re-renders (rendering stays pure). */
export function useNow() {
  const [now] = useState(() => Date.now());
  return now;
}

/** "3 days ago" style dates, with the full date on hover. */
export function When({ value }: { value: string | null | undefined }) {
  const now = useNow();
  if (!value) return <span className="text-text-muted">—</span>;
  const date = new Date(value);
  const days = Math.round((now - date.getTime()) / 86_400_000);
  const text =
    days === 0
      ? "today"
      : days === 1
        ? "yesterday"
        : days < 30
          ? `${days} days ago`
          : date.toLocaleDateString();
  return (
    <time dateTime={value} title={date.toLocaleString()} className="whitespace-nowrap">
      {text}
    </time>
  );
}

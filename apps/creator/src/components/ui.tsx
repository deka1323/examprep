import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "danger" | "ghost";

export function Button({
  variant = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-[color,background-color,filter,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
        variant === "primary" &&
          "bg-(image:--ep-gradient-hero) text-white shadow-raised hover:brightness-110 active:brightness-95",
        variant === "secondary" &&
          "border border-border bg-surface shadow-card hover:bg-surface-muted",
        variant === "danger" &&
          "border border-wrong/40 bg-wrong-surface text-wrong hover:opacity-90",
        variant === "ghost" && "text-text-muted hover:bg-surface-muted hover:text-text",
        className,
      )}
    />
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cx("rounded-card border border-border bg-surface shadow-card", className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

type Tone = "neutral" | "good" | "bad" | "warn" | "accent";

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        tone === "neutral" && "bg-surface-muted text-text-muted",
        tone === "good" && "bg-correct-surface text-correct",
        tone === "bad" && "bg-wrong-surface text-wrong",
        tone === "warn" && "bg-caution-surface text-caution",
        tone === "accent" && "bg-accent text-on-accent",
      )}
    >
      {children}
    </span>
  );
}

const field =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm placeholder:text-text-muted";

/** Full width unless the caller sets a width (both classes would clash in the stylesheet). */
const width = (className?: string) =>
  className && /(^|\s)(w-|min-w-|max-w-|flex-1)/.test(className) ? "" : "w-full";

export function Input(props: ComponentProps<"input">) {
  return <input {...props} className={cx(field, width(props.className), "h-9", props.className)} />;
}

export function Textarea(props: ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={cx(field, width(props.className), "min-h-20", props.className)}
    />
  );
}

export function Select(props: ComponentProps<"select">) {
  return (
    <select {...props} className={cx(field, width(props.className), "h-9", props.className)} />
  );
}

export function Label({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <span className="mb-1 block text-xs font-semibold tracking-wide text-text-muted uppercase">
      {children}
      {hint ? <span className="ml-1 font-normal normal-case tracking-normal">({hint})</span> : null}
    </span>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Card className="px-6 py-12 text-center">
      <p className="font-semibold">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-md text-text-muted">{children}</div> : null}
    </Card>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message =
    typeof error === "object" &&
    error &&
    "describe" in error &&
    typeof error.describe === "function"
      ? (error.describe as () => string)()
      : error instanceof Error
        ? error.message
        : String(error);
  return (
    <p className="rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong" role="alert">
      {message}
    </p>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-text-muted">
      {children}
    </kbd>
  );
}

/** An on/off switch with an accessible name. */
export function Toggle({
  checked,
  label,
  onChange,
  disabled,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
      className={cx(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-accent" : "bg-border",
      )}
    >
      <span
        className={cx(
          "absolute top-0.5 left-0 size-5 rounded-full bg-surface shadow transition-transform",
          checked ? "translate-x-5.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export { cx };

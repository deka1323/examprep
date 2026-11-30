"use client";

import { CornerDownLeft, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";

import { cx, Kbd } from "./ui";

export interface Command {
  id: string;
  label: string;
  /** Where it belongs in the list ("Pages", "Theme", "Account"). */
  group: string;
  Icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  /** Extra words it should match ("drafts" finds the review queue). */
  keywords?: string;
  /** A page to open, or something to run. */
  href?: string;
  run?: () => void;
  /** A count shown at the right, e.g. drafts waiting. */
  badge?: number;
}

/** Matches when every typed word starts a word in the label or keywords (or appears in them). */
function matches(command: Command, query: string): boolean {
  const haystack = `${command.label} ${command.keywords ?? ""} ${command.group}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** True while the user is typing in a field, where a bare "/" must stay a character. */
function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * Jump anywhere from the keyboard: ⌘K (Ctrl+K) or "/" opens a search over every page and a few
 * actions; arrows move, Enter opens, Escape closes. Built on the native <dialog>, so focus is
 * trapped and the page behind is inert.
 */
export function CommandPalette({
  commands,
  open,
  onOpenChange,
}: {
  commands: Command[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      } else if (event.key === "/" && !open && !typing(event.target)) {
        event.preventDefault();
        onOpenChange(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setQuery("");
      setActive(0);
      el.showModal();
      input.current?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const results = useMemo(
    () => (query.trim() ? commands.filter((c) => matches(c, query)) : commands),
    [commands, query],
  );
  const groups = useMemo(() => {
    const byGroup = new Map<string, Command[]>();
    for (const command of results) {
      byGroup.set(command.group, [...(byGroup.get(command.group) ?? []), command]);
    }
    return [...byGroup.entries()];
  }, [results]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(command: Command | undefined) {
    if (!command) return;
    onOpenChange(false);
    if (command.href) router.push(command.href);
    else command.run?.();
  }

  let index = -1;
  return (
    <dialog
      ref={dialog}
      aria-label="Command palette"
      onCancel={(event) => {
        event.preventDefault();
        onOpenChange(false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onOpenChange(false);
      }}
      className="palette mx-auto mt-[12vh] w-[calc(100vw-2rem)] max-w-xl overflow-hidden rounded-card border border-border bg-surface p-0 text-text shadow-overlay backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search size={18} className="text-text-muted" aria-hidden />
        <input
          ref={input}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((i) => Math.min(results.length - 1, i + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(results[active]);
            }
          }}
          placeholder="Go to a page or run a command…"
          aria-label="Search pages and commands"
          aria-controls="palette-results"
          aria-activedescendant={results[active] ? `palette-${results[active].id}` : undefined}
          role="combobox"
          aria-expanded
          className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-text-muted focus-visible:outline-none!"
        />
        <Kbd>Esc</Kbd>
      </div>
      <ul
        ref={list}
        id="palette-results"
        role="listbox"
        className="max-h-[min(60vh,420px)] overflow-y-auto p-2"
      >
        {groups.map(([group, items]) => (
          <li key={group} role="presentation">
            <p className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-text-muted uppercase">
              {group}
            </p>
            <ul role="presentation">
              {items.map((command) => {
                index += 1;
                const i = index;
                const selected = i === active;
                return (
                  <li
                    key={command.id}
                    id={`palette-${command.id}`}
                    role="option"
                    aria-selected={selected}
                    data-index={i}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose(command)}
                    className={cx(
                      "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm",
                      selected ? "bg-accent-soft text-on-accent-soft" : "text-text",
                    )}
                  >
                    <span
                      className={cx(
                        "grid size-7 place-items-center rounded-md",
                        selected ? "bg-surface/70" : "bg-surface-muted",
                      )}
                    >
                      <command.Icon size={15} aria-hidden />
                    </span>
                    <span className="flex-1 font-medium">{command.label}</span>
                    {command.badge ? (
                      <span className="rounded-full bg-accent px-2 text-xs font-semibold text-on-accent tabular-nums">
                        {command.badge}
                      </span>
                    ) : null}
                    {selected ? <CornerDownLeft size={14} aria-hidden /> : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
        {results.length === 0 ? (
          <li className="px-3 py-8 text-center text-sm text-text-muted">
            Nothing matches “{query}”.
          </li>
        ) : null}
      </ul>
      <div className="flex items-center gap-4 border-t border-border bg-surface-muted/40 px-4 py-2 text-xs text-text-muted">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> move
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd> open
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Kbd>⌘K</Kbd> or <Kbd>/</Kbd> anywhere
        </span>
      </div>
    </dialog>
  );
}

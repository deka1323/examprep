"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { cx } from "./ui";

/**
 * A modal dialog on the native <dialog> element: focus moves into it and stays there, Escape
 * and the close button close it, and the page behind is inert. Render it only while it's open
 * (`{selected ? <Modal …/> : null}`), so its content always reflects the chosen row.
 */
export function Modal({
  title,
  subtitle,
  badges,
  onClose,
  size = "lg",
  footer,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Status chips shown beside the title. */
  badges?: ReactNode;
  onClose: () => void;
  size?: "md" | "lg" | "xl";
  /** Actions at the bottom (kept visible while the body scrolls). */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A click on the backdrop lands on the dialog element itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cx(
        "m-auto flex max-h-[min(90vh,960px)] w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-card border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-black/50",
        size === "md" && "max-w-xl",
        size === "lg" && "max-w-3xl",
        size === "xl" && "max-w-5xl",
      )}
    >
      <header className="flex items-start gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold tracking-tight">{title}</h2>
            {badges}
          </div>
          {subtitle ? <p className="mt-0.5 text-sm text-text-muted">{subtitle}</p> : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-lg p-1.5 text-text-muted hover:bg-surface-muted hover:text-text"
        >
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {footer ? (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-muted/40 px-5 py-3">
          {footer}
        </footer>
      ) : null}
    </dialog>
  );
}

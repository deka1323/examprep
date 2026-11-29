"use client";

import { useQuery } from "@tanstack/react-query";
import {
  BookMarked,
  BookOpenCheck,
  CalendarClock,
  ClipboardCheck,
  Clock,
  Cpu,
  Dumbbell,
  CreditCard,
  FileClock,
  FileQuestion,
  GraduationCap,
  LayoutDashboard,
  Library,
  ListChecks,
  LogOut,
  Megaphone,
  MessageSquareHeart,
  Network,
  Radar,
  ScrollText,
  Target,
  TicketPercent,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { api, ApiError } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import type { Overview } from "@/lib/types";

import { ThemeSwitch } from "./theme-switch";

const nav = [
  { href: "/", label: "Overview", Icon: LayoutDashboard },
  { href: "/review", label: "Review queue", Icon: ClipboardCheck, badge: "review" },
  { href: "/questions", label: "Questions", Icon: FileQuestion, badge: "flagged" },
  { href: "/proposals", label: "Exam date updates", Icon: CalendarClock },
  { href: "/facts", label: "Fact base", Icon: Library },
  { href: "/content", label: "Tips & reminders", Icon: MessageSquareHeart, badge: "content" },
  { href: "/exams", label: "Exams", Icon: GraduationCap },
  { href: "/topics", label: "Subjects & topics", Icon: Network },
  { href: "/syllabus", label: "Syllabus", Icon: ScrollText },
  { href: "/tests", label: "Mock tests", Icon: ListChecks },
  { href: "/pet", label: "Physical tests", Icon: Dumbbell },
  { href: "/pyq", label: "Previous-year papers", Icon: FileClock },
  { href: "/references", label: "Reference library", Icon: BookMarked },
  { href: "/targets", label: "Generation targets", Icon: Target },
  { href: "/sources", label: "Sources", Icon: Radar },
  { href: "/jobs", label: "Engine jobs", Icon: Clock },
  { href: "/runs", label: "Engine runs", Icon: Cpu },
  { href: "/plans", label: "Plans", Icon: CreditCard },
  { href: "/coupons", label: "Coupons", Icon: TicketPercent },
  { href: "/creators", label: "Creators", Icon: Megaphone },
  { href: "/students", label: "Students", Icon: Users },
] as const;

/** Staff-only frame: checks the session, then shows the navigation and the page. */
export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ email: string; role: string | null }>("/me"),
    retry: false,
  });
  const overview = useQuery({
    queryKey: ["overview"],
    queryFn: () => api<Overview>("/overview"),
    enabled: me.isSuccess,
    refetchInterval: 60_000,
  });

  const unauthenticated =
    me.error instanceof ApiError && (me.error.status === 401 || me.error.status === 403);
  useEffect(() => {
    if (unauthenticated) router.replace(`/sign-in?next=${encodeURIComponent(pathname)}`);
  }, [unauthenticated, router, pathname]);

  if (me.isPending || unauthenticated) {
    return <div className="grid min-h-dvh place-items-center text-text-muted">Loading…</div>;
  }
  if (me.isError) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div>
          <p className="font-semibold">Can’t reach the API.</p>
          <p className="mt-1 text-text-muted">{me.error.message}</p>
        </div>
      </div>
    );
  }

  // Work waiting for staff, shown as badges in the navigation.
  const badges: Record<string, number> = {
    review: overview.data?.drafts.NEEDS_REVIEW ?? 0,
    flagged: overview.data?.questions.SUSPENDED ?? 0,
    content: overview.data?.contentDrafts ?? 0,
  };

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-border bg-surface px-3 py-5 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <BookOpenCheck className="text-accent" size={22} aria-hidden />
          <span className="text-lg font-bold tracking-tight">Examprep</span>
          <span className="ml-auto rounded bg-surface-muted px-1.5 py-0.5 text-[11px] font-semibold text-text-muted">
            ADMIN
          </span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5" aria-label="Main">
          {nav.map(({ href, label, Icon, ...item }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-surface-muted text-text" : "text-text-muted hover:bg-surface-muted hover:text-text"}`}
              >
                <Icon size={17} aria-hidden />
                {label}
                {"badge" in item && badges[item.badge] ? (
                  <span
                    className={`ml-auto rounded-full px-2 text-xs font-semibold ${item.badge === "flagged" ? "bg-wrong text-surface" : "bg-accent text-on-accent"}`}
                  >
                    {badges[item.badge]}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
        <div className="space-y-3 border-t border-border px-2 pt-4">
          <ThemeSwitch />
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm text-text-muted" title={me.data.email}>
              {me.data.email}
            </span>
            <button
              type="button"
              title="Sign out"
              className="rounded-md p-1.5 text-text-muted hover:bg-surface-muted hover:text-text"
              onClick={async () => {
                await authClient.signOut();
                router.replace("/sign-in");
              }}
            >
              <LogOut size={16} aria-hidden />
              <span className="sr-only">Sign out</span>
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <nav className="-mx-1 mb-6 flex gap-1 overflow-x-auto md:hidden" aria-label="Main">
          {nav.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className="rounded-lg px-3 py-1.5 text-sm whitespace-nowrap text-text-muted hover:bg-surface-muted"
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}

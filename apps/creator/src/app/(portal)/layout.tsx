"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { Button, cx } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { MeContext, type Me } from "@/lib/me";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/students", label: "Students" },
  { href: "/earnings", label: "Earnings" },
  { href: "/payouts", label: "Payouts" },
  { href: "/profile", label: "Profile" },
];

export default function PortalLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me"), retry: false });
  const status = me.error instanceof ApiError ? me.error.status : null;

  useEffect(() => {
    if (status === 401) router.replace("/sign-in");
  }, [status, router]);

  const signOut = () => void authClient.signOut().then(() => router.replace("/sign-in"));

  if (status === 403)
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-bold">No creator account here</h1>
        <p className="mt-2 text-text-muted">
          This email isn&apos;t linked to a creator profile. Use the email you joined with, or the
          onboarding link we sent you.
        </p>
        <Button className="mt-4" onClick={signOut}>
          Sign out
        </Button>
      </main>
    );
  if (!me.data)
    return (
      <p className="p-8 text-center text-text-muted">{me.error ? "Couldn't load." : "Loading…"}</p>
    );

  return (
    <MeContext.Provider value={me.data}>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div className="mr-auto">
            <p className="font-bold">{me.data.name}</p>
            <p className="text-xs text-text-muted">Creator portal · {me.data.code}</p>
          </div>
          <nav className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cx(
                  "rounded-lg px-3 py-1.5 text-sm font-semibold whitespace-nowrap",
                  pathname === item.href
                    ? "bg-accent-soft text-on-accent-soft"
                    : "text-text-muted hover:bg-surface-muted hover:text-text",
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Button variant="ghost" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </MeContext.Provider>
  );
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Terms, type TermsDoc } from "@/components/terms";
import { Badge, Button, Card, ErrorNote, Input, Label } from "@/components/ui";
import { api } from "@/lib/api";
import { rupees } from "@/lib/format";
import { useMe } from "@/lib/me";

interface Totals {
  students: number;
  pro: number;
  newStudents: number;
  newPro: number;
  qualifiedSignups: number;
  settledStudents: number;
  pendingPaise: number;
  payablePaise: number;
  settledPaise: number;
}
interface Summary {
  month: string;
  totals: Totals;
  monthly: Array<{ month: string; students: number; pro: number }>;
  rules: { signupQualifyDays: number; proHoldDays: number; minPayoutPaise: number };
}

function Copyable({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <p className="text-xs font-semibold text-text-muted uppercase">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <span className={mono ? "font-mono text-lg font-bold" : "truncate text-sm"}>{value}</span>
        <Button
          variant="ghost"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() =>
            void navigator.clipboard.writeText(value).then(() => {
              setDone(true);
              setTimeout(() => setDone(false), 1500);
            })
          }
        >
          {done ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
        </Button>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: string;
}) {
  return (
    <Card className="px-4 py-3">
      <p className="text-xs font-semibold text-text-muted uppercase">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${tone ?? ""}`}>{value}</p>
      {hint ? <p className="text-xs text-text-muted">{hint}</p> : null}
    </Card>
  );
}

export default function OverviewPage() {
  const me = useMe();
  const summary = useQuery({ queryKey: ["summary"], queryFn: () => api<Summary>("/summary") });
  const t = summary.data?.totals;
  const max = Math.max(1, ...(summary.data?.monthly.map((m) => m.students) ?? [1]));
  return (
    <>
      {!me.termsCurrent ? <NewTerms /> : null}
      {me.status !== "ACTIVE" ? (
        <p className="mb-4 rounded-lg bg-caution-surface px-3 py-2 text-sm text-caution">
          Your code is {me.status === "PAUSED" ? "paused" : "no longer active"}: new students
          aren&apos;t credited to you right now. Earnings you already have are still paid.
        </p>
      ) : null}
      <Card className="mb-5 grid gap-4 p-5 sm:grid-cols-[auto_1fr]">
        <Copyable label="Your code" value={me.code} mono />
        <Copyable label="Your link" value={me.link} />
        <p className="text-sm text-text-muted sm:col-span-2">
          Share the link in your video descriptions and posts: students who install the app through
          it are credited to you even if they never type the code.
          {me.price?.studentPaise != null
            ? ` Your students pay ${rupees(me.price.studentPaise)} for Pro instead of ${rupees(me.price.regularPaise)}.`
            : ""}{" "}
          You earn {rupees(me.signupRatePaise)} per signup and {rupees(me.proRatePaise)} per Pro
          purchase.
        </p>
      </Card>
      <ErrorNote error={summary.error} />
      {t ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Students" value={t.students} hint={`${t.newStudents} this month`} />
            <Stat label="Pro" value={t.pro} hint={`${t.newPro} this month`} tone="text-correct" />
            <Stat
              label="Due to you"
              value={rupees(t.payablePaise)}
              hint={`${rupees(t.pendingPaise)} more on hold`}
              tone={t.payablePaise ? "text-caution" : undefined}
            />
            <Stat
              label="Paid so far"
              value={rupees(t.settledPaise)}
              hint={`${t.settledStudents} students settled`}
            />
          </div>
          <Card className="mb-5 p-5">
            <h2 className="mb-3 font-semibold">Last six months</h2>
            <div className="grid gap-2">
              {summary.data!.monthly.map((m) => (
                <div
                  key={m.month}
                  className="grid grid-cols-[5rem_1fr_6rem] items-center gap-3 text-sm"
                >
                  <span className="text-text-muted">{m.month}</span>
                  <div className="h-3 rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${(m.students / max) * 100}%` }}
                    />
                  </div>
                  <span className="text-right tabular-nums">
                    {m.students} <span className="text-text-muted">· {m.pro} Pro</span>
                  </span>
                </div>
              ))}
            </div>
          </Card>
          <Card className="p-5 text-sm text-text-muted">
            <h2 className="mb-2 font-semibold text-text">How earnings work</h2>
            <ul className="grid list-disc gap-1 pl-5">
              <li>
                A signup counts when the student signs up with a mobile number and practises within{" "}
                {summary.data!.rules.signupQualifyDays} days.
              </li>
              <li>
                A Pro purchase becomes due {summary.data!.rules.proHoldDays} days after it, in case
                of a refund. Refunded purchases are cancelled.
              </li>
              <li>
                We pay monthly once at least {rupees(summary.data!.rules.minPayoutPaise)} is due;
                smaller amounts carry over.
              </li>
              <li>
                Each student is credited to one creator only, the first whose link or code they
                used.
              </li>
            </ul>
          </Card>
        </>
      ) : null}
    </>
  );
}

/** A newer version of the terms to accept. */
function NewTerms() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const terms = useQuery({
    queryKey: ["terms"],
    queryFn: () => api<{ terms: TermsDoc }>("/terms"),
    enabled: open,
  });
  const accept = useMutation({
    mutationFn: (body: { termsVersion: string; signature: string }) =>
      api("/terms/accept", { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!terms.data) return;
    accept.mutate({
      termsVersion: terms.data.terms.version,
      signature: String(new FormData(event.currentTarget).get("signature") ?? "").trim(),
    });
  }
  return (
    <Card className="mb-5 border-caution p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="warn">Action needed</Badge>
        <p className="flex-1 text-sm">
          We have updated the Creator Partner Terms. Please read and accept them.
        </p>
        {!open ? <Button onClick={() => setOpen(true)}>Read</Button> : null}
      </div>
      {terms.data ? (
        <form onSubmit={submit} className="mt-4 grid gap-3">
          <div className="max-h-72 overflow-y-auto rounded-lg border border-border p-4">
            <Terms terms={terms.data.terms} />
          </div>
          <label>
            <Label hint="type your full legal name">Signature</Label>
            <Input name="signature" required minLength={3} />
          </label>
          <ErrorNote error={accept.error} />
          <Button type="submit" variant="primary" disabled={accept.isPending}>
            I agree
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

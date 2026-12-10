"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Download,
  IndianRupee,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Users,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { StatStrip, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import { api } from "@/lib/api";

// ---- What the API sends ----------------------------------------------------------------------

type State =
  | "PENDING"
  | "ACTIVE"
  | "IN_GRACE_PERIOD"
  | "ON_HOLD"
  | "PAUSED"
  | "CANCELED"
  | "EXPIRED"
  | "REFUNDED"
  | "REVOKED";
const STATES: State[] = [
  "PENDING",
  "ACTIVE",
  "IN_GRACE_PERIOD",
  "ON_HOLD",
  "PAUSED",
  "CANCELED",
  "EXPIRED",
  "REFUNDED",
  "REVOKED",
];

interface Summary {
  series: Array<{
    period: string;
    sales: number;
    grossPaise: number;
    refunds: number;
    refundedPaise: number;
    pending: number;
  }>;
  totals: {
    sales: number;
    grossPaise: number;
    refunds: number;
    refundedPaise: number;
    netPaise: number;
    estimatedPayoutPaise: number;
    pending: number;
    problems: number;
    activePro: number;
  };
  playFee: number;
}

interface Row {
  id: string;
  user_id: string;
  phone: string | null;
  name: string | null;
  plan: string;
  exam_paper: string | null;
  order_id: string | null;
  state: State;
  price_paise: number | null;
  acknowledged: boolean;
  is_test: boolean;
  starts_at: string | null;
  expires_at: string | null;
  refunded_at: string | null;
  created_at: string;
}

interface Detail {
  id: string;
  orderId: string | null;
  state: State;
  pricePaise: number | null;
  currency: string | null;
  acknowledged: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  refundedAt: string | null;
  refundReason: string | null;
  purchaseTokenEnd: string;
  raw: unknown;
  plan: { code: string; nameEn: string; billing: string };
  examPaper: { nameEn: string } | null;
  coupon: { code: string } | null;
  user: {
    id: string;
    phoneNumber: string | null;
    createdAt: string;
    profile: { displayName: string } | null;
  };
  entitlements: Array<{
    id: string;
    tier: string;
    startsAt: string;
    endsAt: string;
    revokedAt: string | null;
    source: string;
  }>;
  events: Array<{
    id: string;
    source: string;
    type: string;
    state: State | null;
    detail: unknown;
    createdAt: string;
  }>;
}

interface Problem {
  id: string;
  purchaseId: string | null;
  source: string;
  type: string;
  detail: unknown;
  createdAt: string;
  purchaseTokenEnd: string;
}

// ---- Helpers -----------------------------------------------------------------------------------

const rupees = (paise: number | null | undefined) =>
  paise === null || paise === undefined
    ? "—"
    : `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const stateTone = (state: State) =>
  state === "ACTIVE"
    ? "good"
    : state === "REFUNDED" || state === "REVOKED"
      ? "bad"
      : state === "PENDING" || state === "ON_HOLD" || state === "IN_GRACE_PERIOD"
        ? "warn"
        : "neutral";

/** Today in India, as YYYY-MM-DD. */
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

type Preset = "today" | "week" | "month" | "30" | "90" | "custom";
function presetRange(preset: Preset, today: string): { from: string; to: string } {
  if (preset === "today") return { from: today, to: today };
  if (preset === "week") {
    const day = new Date(`${today}T00:00:00Z`).getUTCDay();
    return { from: shift(today, -((day + 6) % 7)), to: today };
  }
  if (preset === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: shift(today, preset === "90" ? -89 : -29), to: today };
}

// ---- The page ---------------------------------------------------------------------------------

export default function PaymentsPage() {
  const [tab, setTab] = useState<"payments" | "problems">("payments");
  const [today] = useState(istToday);
  const [preset, setPreset] = useState<Preset>("30");
  const [custom, setCustom] = useState(() => presetRange("30", today));
  const { from, to } = preset === "custom" ? custom : presetRange(preset, today);
  const [group, setGroup] = useState<"day" | "week" | "month">("day");
  const [state, setState] = useState<State | "">("");
  const [search, setSearch] = useState("");
  const [test, setTest] = useState<"exclude" | "include" | "only">("exclude");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const params = new URLSearchParams({
    from,
    to,
    test,
    ...(state ? { state } : {}),
    ...(search.trim() ? { q: search.trim() } : {}),
  });
  const summary = useQuery({
    queryKey: ["payments-summary", from, to, group, test],
    queryFn: () =>
      api<Summary>(`/payments/summary?${new URLSearchParams({ from, to, group, test })}`),
  });
  const list = useQuery({
    queryKey: ["payments", params.toString(), page],
    queryFn: () =>
      api<{ items: Row[]; total: number; page: number }>(
        `/payments?${params}&page=${page}&pageSize=50`,
      ),
  });
  const problems = useQuery({
    queryKey: ["payments-problems"],
    queryFn: () => api<Problem[]>("/payments-problems"),
  });
  const reconcile = useMutation({
    mutationFn: () =>
      api<{ checked: number; failed: number; voided: number; extended: number }>(
        "/payments/reconcile",
        { method: "POST" },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({
        predicate: (q) => String(q.queryKey[0]).startsWith("payments"),
      }),
  });

  const t = summary.data?.totals;
  const maxGross = Math.max(1, ...(summary.data?.series.map((s) => s.grossPaise) ?? [1]));
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / 50)) : 1;

  return (
    <div>
      <PageHeader
        title="Payments"
        description="Every Google Play purchase, what it gave the student, refunds and checks with Play. Amounts are what students paid; Google's fee comes off before the payout."
        actions={
          <div className="flex gap-2">
            <a
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-semibold hover:bg-surface-muted"
              href={`/admin/v1/payments/export.csv?${params}`}
            >
              <Download size={15} aria-hidden /> Export CSV
            </a>
            <Button onClick={() => reconcile.mutate()} disabled={reconcile.isPending}>
              <RefreshCw size={15} aria-hidden />{" "}
              {reconcile.isPending ? "Checking…" : "Check with Play now"}
            </Button>
          </div>
        }
      />
      <ErrorNote error={reconcile.error} />
      {reconcile.data ? (
        <p className="mb-4 text-sm text-text-muted">
          Checked {reconcile.data.checked} purchases ({reconcile.data.failed} failed),{" "}
          {reconcile.data.voided} refunds found, {reconcile.data.extended} Pro passes extended for
          moved exams.
        </p>
      ) : null}

      <Tabs
        label="Payments"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "payments", label: "Payments" },
          { id: "problems", label: "Problems", count: problems.data?.length },
        ]}
      />

      {tab === "payments" ? (
        <>
          {/* Filters */}
          <Card className="mb-4 flex flex-wrap items-end gap-3 p-3">
            <div>
              <Label>Period</Label>
              <Select value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>
                <option value="today">Today</option>
                <option value="week">This week</option>
                <option value="month">This month</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
                <option value="custom">Custom…</option>
              </Select>
            </div>
            {preset === "custom" ? (
              <>
                <div>
                  <Label>From</Label>
                  <Input
                    type="date"
                    value={custom.from}
                    onChange={(e) => setCustom({ ...custom, from: e.target.value })}
                  />
                </div>
                <div>
                  <Label>To</Label>
                  <Input
                    type="date"
                    value={custom.to}
                    onChange={(e) => setCustom({ ...custom, to: e.target.value })}
                  />
                </div>
              </>
            ) : null}
            <div>
              <Label>Group by</Label>
              <Select value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              <Select
                value={state}
                onChange={(e) => {
                  setState(e.target.value as State | "");
                  setPage(1);
                }}
              >
                <option value="">All</option>
                {STATES.map((s) => (
                  <option key={s} value={s}>
                    {s.toLowerCase().replaceAll("_", " ")}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Test purchases</Label>
              <Select value={test} onChange={(e) => setTest(e.target.value as typeof test)}>
                <option value="exclude">Hide</option>
                <option value="include">Include</option>
                <option value="only">Only tests</option>
              </Select>
            </div>
            <div className="min-w-56 flex-1">
              <Label>Search</Label>
              <Input
                placeholder="Phone, name, order id (GPA.…), purchase or user id"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </Card>

          <ErrorNote error={summary.error} />
          {t ? (
            <StatStrip
              items={[
                { label: "Sales", value: t.sales, Icon: ReceiptText, hint: `${t.pending} pending` },
                { label: "Paid by students", value: rupees(t.grossPaise), Icon: IndianRupee },
                {
                  label: "Refunded",
                  value: rupees(t.refundedPaise),
                  hint: `${t.refunds} refunds`,
                  tone: t.refunds ? "warn" : "neutral",
                  Icon: RotateCcw,
                },
                {
                  label: "You receive (est.)",
                  value: rupees(t.estimatedPayoutPaise),
                  hint: `after Google's ${Math.round((summary.data?.playFee ?? 0) * 100)}%`,
                  tone: "good",
                  Icon: IndianRupee,
                },
                { label: "Pro students now", value: t.activePro, Icon: Users },
                {
                  label: "Problems",
                  value: t.problems,
                  tone: t.problems ? "bad" : "neutral",
                  Icon: AlertTriangle,
                  onClick: () => setTab("problems"),
                },
              ]}
            />
          ) : null}

          {/* Sales by period */}
          {summary.data?.series.length ? (
            <Card className="mb-5 p-4">
              <p className="mb-3 text-sm font-semibold">Paid by students, by {group}</p>
              <div className="flex h-40 items-end gap-1">
                {summary.data.series.map((s) => (
                  <div
                    key={s.period}
                    className="group relative flex flex-1 flex-col justify-end"
                    title={`${s.period}: ${s.sales} sales, ${rupees(s.grossPaise)}, ${s.refunds} refunds`}
                  >
                    <div
                      className="rounded-t bg-accent"
                      style={{ height: `${Math.max(2, (s.grossPaise / maxGross) * 100)}%` }}
                    />
                    {s.refundedPaise ? (
                      <div
                        className="bg-wrong"
                        style={{ height: `${(s.refundedPaise / maxGross) * 100}%` }}
                      />
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="mt-2 flex justify-between text-xs text-text-muted">
                <span>{summary.data.series[0]!.period}</span>
                <span>{summary.data.series.at(-1)!.period}</span>
              </div>
            </Card>
          ) : null}

          {/* The list */}
          <ErrorNote error={list.error} />
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-text-muted">
                  <th className="p-3 font-semibold">When</th>
                  <th className="p-3 font-semibold">Student</th>
                  <th className="p-3 font-semibold">Order</th>
                  <th className="p-3 font-semibold">Plan</th>
                  <th className="p-3 text-right font-semibold">Amount</th>
                  <th className="p-3 font-semibold">Status</th>
                  <th className="p-3 font-semibold">Pro until</th>
                </tr>
              </thead>
              <tbody>
                {list.data?.items.map((r) => (
                  <tr
                    key={r.id}
                    className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-muted"
                    onClick={() => setOpen(r.id)}
                  >
                    <td className="p-3 whitespace-nowrap">
                      {new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                    </td>
                    <td className="p-3">
                      <div className="font-medium">{r.name ?? "—"}</div>
                      <div className="text-xs text-text-muted">{r.phone ?? r.user_id}</div>
                    </td>
                    <td className="p-3 font-mono text-xs">{r.order_id ?? "—"}</td>
                    <td className="p-3">
                      {r.plan}
                      {r.exam_paper ? (
                        <div className="text-xs text-text-muted">{r.exam_paper}</div>
                      ) : null}
                    </td>
                    <td className="p-3 text-right tabular-nums">{rupees(r.price_paise)}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={stateTone(r.state)}>{r.state.toLowerCase()}</Badge>
                        {r.is_test ? <Badge tone="neutral">test</Badge> : null}
                        {!r.acknowledged && r.state === "ACTIVE" ? (
                          <Badge tone="warn">not acknowledged</Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {r.expires_at ? new Date(r.expires_at).toLocaleDateString("en-IN") : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.data && list.data.items.length === 0 ? (
              <EmptyState title="No payments match">
                Try a longer period, or clear the search and status.
              </EmptyState>
            ) : null}
          </Card>
          {list.data && list.data.total > 50 ? (
            <div className="mt-3 flex items-center justify-end gap-2 text-sm">
              <span className="text-text-muted">
                Page {page} of {pages} · {list.data.total} payments
              </span>
              <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <ProblemsList problems={problems.data ?? []} error={problems.error} onOpen={setOpen} />
      )}

      {open ? <PaymentDetail id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function ProblemsList({
  problems,
  error,
  onOpen,
}: {
  problems: Problem[];
  error: unknown;
  onOpen: (id: string) => void;
}) {
  const explain: Record<string, string> = {
    unknown_token:
      "Play did not recognise a purchase the app reported (fake, another app's, or very old).",
    acknowledge_failed:
      "Couldn't acknowledge with Play. Retried daily; Play refunds unacknowledged purchases after 3 days.",
    refund_failed: "Play did not accept a refund.",
    error: "Something failed while handling this purchase.",
  };
  return (
    <>
      <ErrorNote error={error} />
      {problems.length === 0 ? (
        <EmptyState title="No problems">Purchases are verified and acknowledged.</EmptyState>
      ) : (
        <Card className="divide-y divide-border">
          {problems.map((p) => (
            <div key={p.id} className="flex flex-wrap items-start gap-3 p-3 text-sm">
              <Badge tone="bad">{p.type.replaceAll("_", " ")}</Badge>
              <div className="min-w-0 flex-1">
                <p>{explain[p.type] ?? p.type}</p>
                <p className="text-xs text-text-muted">
                  {p.source.toLowerCase()} · token …{p.purchaseTokenEnd} ·{" "}
                  <When value={p.createdAt} />
                </p>
              </div>
              {p.purchaseId ? (
                <Button variant="ghost" onClick={() => onOpen(p.purchaseId!)}>
                  Open
                </Button>
              ) : null}
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

function PaymentDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["payment", id],
    queryFn: () => api<Detail>(`/payments/${id}`),
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      predicate: (q) => String(q.queryKey[0]).startsWith("payment"),
    });
  const recheck = useMutation({
    mutationFn: () => api(`/payments/${id}/recheck`, { method: "POST" }),
    onSuccess: refresh,
  });
  const [refunding, setRefunding] = useState(false);
  const [reason, setReason] = useState("DUPLICATE");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState("");
  const refund = useMutation({
    mutationFn: () =>
      api(`/payments/${id}/refund`, {
        method: "POST",
        body: { reason, note, confirmOrderId: confirm },
      }),
    onSuccess: () => {
      setRefunding(false);
      return refresh();
    },
  });
  const d = detail.data;
  const refundable = d && d.orderId && d.state !== "REFUNDED" && d.state !== "REVOKED";

  return (
    <Modal
      title={d ? `${d.plan.nameEn} · ${rupees(d.pricePaise)}` : "Payment"}
      subtitle={d?.orderId ?? undefined}
      badges={d ? <Badge tone={stateTone(d.state)}>{d.state.toLowerCase()}</Badge> : null}
      onClose={onClose}
      size="xl"
      footer={
        d ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => recheck.mutate()} disabled={recheck.isPending}>
              <RefreshCw size={15} aria-hidden /> Re-check with Play
            </Button>
            {refundable ? (
              <Button variant="danger" onClick={() => setRefunding(true)}>
                <RotateCcw size={15} aria-hidden /> Refund…
              </Button>
            ) : null}
          </div>
        ) : null
      }
    >
      <ErrorNote error={detail.error ?? recheck.error} />
      {d ? (
        <div className="space-y-5 text-sm">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
            <Field label="Student">
              {d.user.profile?.displayName ?? "—"}
              <span className="block text-xs text-text-muted">
                {d.user.phoneNumber ?? d.user.id}
              </span>
            </Field>
            <Field label="Paid on">
              {new Date(d.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
            </Field>
            <Field label="Amount">
              {rupees(d.pricePaise)} {d.currency && d.currency !== "INR" ? d.currency : ""}
            </Field>
            <Field label="Pro from">
              {d.startsAt ? new Date(d.startsAt).toLocaleDateString("en-IN") : "—"}
            </Field>
            <Field label="Pro until">
              {d.expiresAt ? new Date(d.expiresAt).toLocaleDateString("en-IN") : "—"}
            </Field>
            <Field label="Acknowledged">{d.acknowledged ? "Yes" : "No"}</Field>
            <Field label="Coupon">{d.coupon?.code ?? "—"}</Field>
            <Field label="Token">…{d.purchaseTokenEnd}</Field>
            {d.refundedAt ? (
              <Field label="Refunded">
                {new Date(d.refundedAt).toLocaleString("en-IN")}
                <span className="block text-xs text-text-muted">{d.refundReason}</span>
              </Field>
            ) : null}
          </dl>

          <section>
            <h3 className="mb-2 font-semibold">Access it gave</h3>
            {d.entitlements.length === 0 ? (
              <p className="text-text-muted">None.</p>
            ) : (
              <ul className="space-y-1">
                {d.entitlements.map((e) => (
                  <li key={e.id}>
                    {e.tier} · {new Date(e.startsAt).toLocaleDateString("en-IN")} →{" "}
                    {new Date(e.endsAt).toLocaleDateString("en-IN")}
                    {e.revokedAt ? <Badge tone="bad">revoked</Badge> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Timeline</h3>
            <ol className="space-y-2 border-l border-border pl-4">
              {d.events.map((e) => (
                <li key={e.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{e.type.replaceAll("_", " ")}</span>
                    <Badge>{e.source.toLowerCase()}</Badge>
                    {e.state ? (
                      <Badge tone={stateTone(e.state)}>{e.state.toLowerCase()}</Badge>
                    ) : null}
                    <span className="text-xs text-text-muted">
                      {new Date(e.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                    </span>
                  </div>
                  {e.detail ? (
                    <pre className="mt-1 max-h-32 overflow-auto rounded bg-surface-muted p-2 text-xs">
                      {JSON.stringify(e.detail, null, 2)}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>

          <details>
            <summary className="cursor-pointer font-semibold">
              Play&apos;s latest answer (raw)
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded bg-surface-muted p-2 text-xs">
              {JSON.stringify(d.raw, null, 2)}
            </pre>
          </details>

          {refunding ? (
            <Card className="space-y-3 border-wrong p-4">
              <p className="font-semibold">Refund this payment</p>
              <p className="text-text-muted">
                Google refunds the student and Pro ends at once. Under the refund policy, refunds
                are for duplicate payments and payments whose Pro never worked. This can&apos;t be
                undone.
              </p>
              <div>
                <Label>Reason</Label>
                <Select value={reason} onChange={(e) => setReason(e.target.value)}>
                  <option value="DUPLICATE">Paid twice</option>
                  <option value="NOT_ACTIVATED">Paid, but Pro didn&apos;t activate</option>
                  <option value="TECHNICAL">Other technical problem</option>
                  <option value="OTHER">Other (explain below)</option>
                </Select>
              </div>
              <div>
                <Label>Note (who asked, what happened)</Label>
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <div>
                <Label hint={`Type ${d.orderId} to confirm`}>Order id</Label>
                <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </div>
              <ErrorNote error={refund.error} />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setRefunding(false)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  disabled={refund.isPending || note.trim().length < 3 || confirm !== d.orderId}
                  onClick={() => refund.mutate()}
                >
                  {refund.isPending ? "Refunding…" : `Refund ${rupees(d.pricePaise)}`}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold tracking-wide text-text-muted uppercase">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

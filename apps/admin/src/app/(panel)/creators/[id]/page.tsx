"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Eye, Link2, Wallet } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Details, Section, StatStrip, Tabs, When } from "@/components/display";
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
  Toggle,
} from "@/components/ui";
import { CopyButton, offerOptionLabel, useOfferOptions } from "@/components/creator-bits";
import { api } from "@/lib/api";
import {
  EARNING_LABEL,
  EARNING_TONE,
  METHOD_LABEL,
  rupees,
  STATUS_TONE,
  thisMonth,
  type Creator,
  type CreatorTotals,
  type EarningStatus,
  type Method,
} from "@/lib/creators";

interface Detail {
  creator: Creator;
  month: string;
  totals: CreatorTotals;
  monthly: Array<{ month: string; students: number; pro: number }>;
  bankAccounts: Array<{
    id: string;
    status: "PENDING" | "ACTIVE" | "REJECTED" | "REPLACED";
    holderName: string;
    account: string | null;
    ifsc: string | null;
    bankName: string | null;
    upiId: string | null;
    requestedAt: string;
    reviewNote: string | null;
  }>;
  account: { email: string; kind: string; banned: boolean } | null;
}
interface Student {
  userId: string;
  name: string;
  phone: string | null;
  guest: boolean;
  joinedAt: string;
  creditedAt: string | null;
  method: Method | null;
  district: string | null;
  plan: "BASIC" | "PRO";
  proAt: string | null;
  signup: { status: EarningStatus; amountPaise: number } | null;
  pro: { status: EarningStatus; amountPaise: number } | null;
}
interface Earning {
  id: string;
  kind: "SIGNUP" | "PRO" | "ADJUSTMENT";
  method: Method;
  amountPaise: number;
  status: EarningStatus;
  eventAt: string;
  payableAt: string;
  reason: string | null;
  payoutId: string | null;
  user: { name: string; phoneNumber: string | null } | null;
}
interface Payout {
  id: string;
  amountPaise: number;
  studentsCount: number;
  method: string;
  reference: string;
  paidOn: string;
  payee: string;
  note: string | null;
}

type Tab = "overview" | "students" | "earnings" | "payouts" | "bank";

function EarningBadge({ e }: { e: { status: EarningStatus; amountPaise: number } | null }) {
  if (!e) return <span className="text-xs text-text-muted">—</span>;
  return (
    <Badge tone={EARNING_TONE[e.status]}>
      {rupees(e.amountPaise)} {EARNING_LABEL[e.status]}
    </Badge>
  );
}

/** One creator: numbers, students, every earning, payouts and payout account. */
export default function CreatorPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("overview");
  const [month, setMonth] = useState(thisMonth);
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: ["creator", id, month],
    queryFn: () => api<Detail>(`/creators/${id}?month=${month}`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["creator", id] });
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/creators/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const invite = useMutation({
    mutationFn: () => api<{ inviteUrl: string }>(`/creators/${id}/invite`, { method: "POST" }),
    onSuccess: (r) => {
      setInviteUrl(r.inviteUrl);
      void refresh();
    },
  });

  const data = detail.data;
  if (!data)
    return (
      <>
        <ErrorNote error={detail.error} />
        {detail.isLoading ? <p className="text-text-muted">Loading…</p> : null}
      </>
    );
  const { creator, totals } = data;
  const pendingBanks = data.bankAccounts.filter((b) => b.status === "PENDING").length;

  return (
    <>
      <Link
        href="/creators"
        className="mb-3 inline-flex items-center gap-1 text-sm text-text-muted hover:text-text"
      >
        <ArrowLeft size={14} aria-hidden /> Creators
      </Link>
      <PageHeader
        title={creator.name}
        description={`Code ${creator.code} · ${rupees(creator.signupRatePaise)} per signup, ${rupees(creator.proRatePaise)} per Pro${creator.offer?.pricePaise != null ? ` · students pay ${rupees(creator.offer.pricePaise)}` : " · no discount"}`}
        actions={
          <>
            <Badge tone={STATUS_TONE[creator.status]}>{creator.status.toLowerCase()}</Badge>
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="w-40"
              aria-label="Month"
            />
            {creator.status === "INVITED" ? (
              <Button onClick={() => invite.mutate()} disabled={invite.isPending}>
                <Link2 size={16} aria-hidden /> New onboarding link
              </Button>
            ) : creator.status === "ACTIVE" ? (
              <Button onClick={() => patch.mutate({ status: "PAUSED" })}>Pause</Button>
            ) : creator.status === "PAUSED" ? (
              <Button onClick={() => patch.mutate({ status: "ACTIVE" })}>Resume</Button>
            ) : null}
            <Button onClick={() => setEditing(true)}>Edit</Button>
            <Button
              variant="primary"
              onClick={() => setPaying(true)}
              disabled={totals.payablePaise <= 0 || creator.status === "INVITED"}
            >
              <Wallet size={16} aria-hidden /> Record payout
            </Button>
          </>
        }
      />
      <ErrorNote error={patch.error ?? invite.error} />
      {inviteUrl ? (
        <Card className="mb-4 flex items-center gap-2 px-4 py-3">
          <span className="text-sm text-text-muted">
            Send this onboarding link (works once, 7 days):
          </span>
          <code className="min-w-0 flex-1 truncate text-sm">{inviteUrl}</code>
          <CopyButton value={inviteUrl} label="Copy the onboarding link" />
        </Card>
      ) : null}
      <StatStrip
        items={[
          {
            label: "Students",
            value: totals.students,
            hint: `${totals.confirmed} link/code · ${totals.selfReported} said so · ${totals.clickMatched} probable`,
          },
          { label: "Pro", value: totals.pro, hint: `${totals.newPro} in ${month}`, tone: "good" },
          {
            label: "Qualified signups",
            value: totals.qualifiedSignups,
            hint: `${totals.newStudents} new in ${month}`,
          },
          { label: "On hold", value: rupees(totals.pendingPaise), hint: "Pro refund hold" },
          {
            label: "To pay",
            value: rupees(totals.payablePaise),
            tone: totals.payablePaise > 0 ? "warn" : undefined,
            hint: "payable now",
          },
          {
            label: "Paid",
            value: rupees(totals.settledPaise),
            hint: `${totals.settledStudents} students settled`,
          },
        ]}
      />
      <Tabs<Tab>
        label="Creator sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "students", label: "Students", count: totals.students },
          { id: "earnings", label: "Earnings" },
          { id: "payouts", label: "Payouts" },
          { id: "bank", label: "Payout account", ...(pendingBanks ? { count: pendingBanks } : {}) },
        ]}
      />
      {tab === "overview" ? (
        <Overview data={data} onListed={(isListed) => patch.mutate({ isListed })} />
      ) : null}
      {tab === "students" ? <Students id={id} /> : null}
      {tab === "earnings" ? <Earnings id={id} /> : null}
      {tab === "payouts" ? <Payouts id={id} /> : null}
      {tab === "bank" ? <Bank id={id} data={data} onDone={refresh} /> : null}
      {paying ? (
        <PayoutModal
          id={id}
          amountPaise={totals.payablePaise}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            void refresh();
            void queryClient.invalidateQueries({ queryKey: ["creator-payouts", id] });
            void queryClient.invalidateQueries({ queryKey: ["creator-earnings", id] });
          }}
        />
      ) : null}
      {editing ? (
        <EditModal creator={creator} onClose={() => setEditing(false)} onDone={refresh} />
      ) : null}
    </>
  );
}

function Overview({ data, onListed }: { data: Detail; onListed: (on: boolean) => void }) {
  const c = data.creator;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <Section title="Code and link">
          <Details
            columns={2}
            items={[
              { label: "Code", value: <span className="font-mono font-semibold">{c.code}</span> },
              {
                label: "Link",
                value: (
                  <span className="flex items-center gap-1">
                    <code className="truncate text-xs">{c.link}</code>
                    <CopyButton value={c.link} label="Copy link" />
                  </span>
                ),
              },
              {
                label: "Student price",
                value: c.offer
                  ? `${c.offer.labelEn}${c.offer.pricePaise != null ? ` · ${rupees(c.offer.pricePaise)}` : ""}`
                  : "No discount",
              },
              {
                label: "In “heard about us” list",
                value: (
                  <Toggle checked={c.isListed} label="Listed in the app" onChange={onListed} />
                ),
              },
            ]}
          />
        </Section>
        <Section title="Last six months">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-muted uppercase">
              <tr>
                <th className="py-1">Month</th>
                <th className="py-1 text-right">Students</th>
                <th className="py-1 text-right">Pro</th>
              </tr>
            </thead>
            <tbody>
              {data.monthly.map((m) => (
                <tr key={m.month} className="border-t border-border">
                  <td className="py-1">{m.month}</td>
                  <td className="py-1 text-right tabular-nums">{m.students}</td>
                  <td className="py-1 text-right tabular-nums">{m.pro}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </Card>
      <Card className="p-5">
        <Section title="Profile">
          <Details
            columns={2}
            items={[
              { label: "Legal name", value: c.legalName },
              { label: "Email", value: c.email },
              { label: "Mobile", value: c.phone },
              { label: "PAN", value: c.pan },
              { label: "Address", value: c.address, wide: true },
              {
                label: "Channel",
                value: c.channelUrl ? (
                  <a
                    href={c.channelUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-accent"
                  >
                    Open <ExternalLink size={13} aria-hidden />
                  </a>
                ) : null,
              },
              {
                label: "Other links",
                value: c.links?.length
                  ? c.links.map((l) => (
                      <a
                        key={l.url}
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mr-2 text-accent"
                      >
                        {l.kind}
                      </a>
                    ))
                  : null,
              },
              {
                label: "Portal sign-in",
                value: data.account?.email ?? (c.status === "INVITED" ? "not onboarded yet" : null),
              },
              {
                label: "Terms",
                value: c.termsAcceptedAt
                  ? `v${c.termsVersion}, signed “${c.termsSignature}” on ${new Date(c.termsAcceptedAt).toLocaleString("en-IN")} from ${c.termsAcceptedIp ?? "?"}`
                  : "not accepted yet",
                wide: true,
              },
              { label: "Notes", value: c.notes, wide: true },
            ]}
          />
        </Section>
      </Card>
    </div>
  );
}

function Students({ id }: { id: string }) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<"all" | "pro" | "basic">("all");
  const students = useQuery({
    queryKey: ["creator-students", id, filter, page],
    queryFn: () =>
      api<{ total: number; students: Student[] }>(
        `/creators/${id}/students?filter=${filter}&page=${page}`,
      ),
  });
  const rows = students.data?.students ?? [];
  const pages = Math.ceil((students.data?.total ?? 0) / 50);
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Select
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as typeof filter);
            setPage(0);
          }}
          className="w-40"
          aria-label="Plan"
        >
          <option value="all">All students</option>
          <option value="pro">Pro</option>
          <option value="basic">Basic</option>
        </Select>
        <span className="text-sm text-text-muted">{students.data?.total ?? 0} students</span>
      </div>
      <ErrorNote error={students.error} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface-muted text-left text-xs text-text-muted uppercase">
            <tr>
              <th className="px-4 py-2">Student</th>
              <th className="px-4 py-2">District</th>
              <th className="px-4 py-2">Credited</th>
              <th className="px-4 py-2">How</th>
              <th className="px-4 py-2">Plan</th>
              <th className="px-4 py-2">Signup</th>
              <th className="px-4 py-2">Pro</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.userId} className="border-t border-border">
                <td className="px-4 py-2">
                  <p className="font-medium">{s.guest ? "Guest (not signed up)" : s.name}</p>
                  <p className="text-xs text-text-muted">{s.phone ?? ""}</p>
                </td>
                <td className="px-4 py-2">{s.district ?? "—"}</td>
                <td className="px-4 py-2">
                  <When value={s.creditedAt ?? s.joinedAt} />
                </td>
                <td className="px-4 py-2">{s.method ? METHOD_LABEL[s.method] : "—"}</td>
                <td className="px-4 py-2">
                  <Badge tone={s.plan === "PRO" ? "accent" : "neutral"}>
                    {s.plan === "PRO" ? "Pro" : "Basic"}
                  </Badge>
                </td>
                <td className="px-4 py-2">
                  <EarningBadge e={s.signup} />
                </td>
                <td className="px-4 py-2">
                  <EarningBadge e={s.pro} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && !students.isLoading ? (
        <p className="px-4 py-8 text-center text-text-muted">No students credited yet.</p>
      ) : null}
      {pages > 1 ? (
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2">
          <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-sm text-text-muted">
            {page + 1} / {pages}
          </span>
          <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Earnings({ id }: { id: string }) {
  const [status, setStatus] = useState<"" | EarningStatus>("");
  const [page, setPage] = useState(0);
  const earnings = useQuery({
    queryKey: ["creator-earnings", id, status, page],
    queryFn: () =>
      api<{ total: number; earnings: Earning[] }>(
        `/creators/${id}/earnings?page=${page}${status ? `&status=${status}` : ""}`,
      ),
  });
  const rows = earnings.data?.earnings ?? [];
  const pages = Math.ceil((earnings.data?.total ?? 0) / 50);
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(0);
          }}
          className="w-44"
          aria-label="Status"
        >
          <option value="">Every earning</option>
          {(["PENDING", "PAYABLE", "SETTLED", "REVERSED"] as const).map((s) => (
            <option key={s} value={s}>
              {EARNING_LABEL[s]}
            </option>
          ))}
        </Select>
        <span className="text-sm text-text-muted">{earnings.data?.total ?? 0} lines</span>
      </div>
      <ErrorNote error={earnings.error} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface-muted text-left text-xs text-text-muted uppercase">
            <tr>
              <th className="px-4 py-2">When</th>
              <th className="px-4 py-2">For</th>
              <th className="px-4 py-2">Student</th>
              <th className="px-4 py-2">Credit</th>
              <th className="px-4 py-2 text-right">Amount</th>
              <th className="px-4 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="border-t border-border">
                <td className="px-4 py-2">
                  <When value={e.eventAt} />
                </td>
                <td className="px-4 py-2">
                  {e.kind === "SIGNUP"
                    ? "Signup"
                    : e.kind === "PRO"
                      ? "Pro purchase"
                      : "Adjustment"}
                  {e.reason ? <p className="text-xs text-text-muted">{e.reason}</p> : null}
                </td>
                <td className="px-4 py-2">
                  {e.user?.name ?? "—"}{" "}
                  <span className="text-xs text-text-muted">{e.user?.phoneNumber ?? ""}</span>
                </td>
                <td className="px-4 py-2">{METHOD_LABEL[e.method]}</td>
                <td className="px-4 py-2 text-right tabular-nums">{rupees(e.amountPaise)}</td>
                <td className="px-4 py-2">
                  <Badge tone={EARNING_TONE[e.status]}>{EARNING_LABEL[e.status]}</Badge>
                  {e.status === "PENDING" ? (
                    <span className="ml-1 text-xs text-text-muted">
                      until {new Date(e.payableAt).toLocaleDateString("en-IN")}
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && !earnings.isLoading ? (
        <p className="px-4 py-8 text-center text-text-muted">Nothing earned yet.</p>
      ) : null}
      {pages > 1 ? (
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2">
          <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Payouts({ id }: { id: string }) {
  const payouts = useQuery({
    queryKey: ["creator-payouts", id],
    queryFn: () => api<Payout[]>(`/creators/${id}/payouts`),
  });
  if (payouts.data && !payouts.data.length)
    return <EmptyState title="No payouts yet">Record one after paying what’s payable.</EmptyState>;
  return (
    <Card className="overflow-hidden">
      <ErrorNote error={payouts.error} />
      <table className="w-full text-sm">
        <thead className="bg-surface-muted text-left text-xs text-text-muted uppercase">
          <tr>
            <th className="px-4 py-2">Paid on</th>
            <th className="px-4 py-2 text-right">Amount</th>
            <th className="px-4 py-2 text-right">Students</th>
            <th className="px-4 py-2">Method</th>
            <th className="px-4 py-2">Reference</th>
            <th className="px-4 py-2">To</th>
          </tr>
        </thead>
        <tbody>
          {payouts.data?.map((p) => (
            <tr key={p.id} className="border-t border-border">
              <td className="px-4 py-2">{new Date(p.paidOn).toLocaleDateString("en-IN")}</td>
              <td className="px-4 py-2 text-right font-semibold tabular-nums">
                {rupees(p.amountPaise)}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">{p.studentsCount}</td>
              <td className="px-4 py-2">{p.method}</td>
              <td className="px-4 py-2 font-mono text-xs">{p.reference}</td>
              <td className="px-4 py-2">
                {p.payee}
                {p.note ? <p className="text-xs text-text-muted">{p.note}</p> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Bank({ id, data, onDone }: { id: string; data: Detail; onDone: () => void }) {
  const review = useMutation({
    mutationFn: ({ bankId, approve }: { bankId: string; approve: boolean }) =>
      api(`/creators/${id}/bank-accounts/${bankId}/review`, {
        method: "POST",
        body: { approve, note: null },
      }),
    onSuccess: onDone,
  });
  if (!data.bankAccounts.length)
    return (
      <EmptyState title="No payout account yet">The creator adds it during onboarding.</EmptyState>
    );
  return (
    <div className="grid gap-3">
      <ErrorNote error={review.error} />
      {data.bankAccounts.map((b) => (
        <Card key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{b.holderName}</p>
            <p className="text-sm text-text-muted">
              {[b.bankName, b.ifsc, b.account, b.upiId].filter(Boolean).join(" · ")}
            </p>
            <p className="text-xs text-text-muted">
              asked <When value={b.requestedAt} />
              {b.reviewNote ? ` · ${b.reviewNote}` : ""}
            </p>
          </div>
          <Badge
            tone={b.status === "ACTIVE" ? "good" : b.status === "PENDING" ? "warn" : "neutral"}
          >
            {b.status === "ACTIVE" ? "paid here" : b.status.toLowerCase()}
          </Badge>
          {b.status === "PENDING" ? (
            <>
              <Button
                variant="danger"
                disabled={review.isPending}
                onClick={() => review.mutate({ bankId: b.id, approve: false })}
              >
                Reject
              </Button>
              <Button
                variant="primary"
                disabled={review.isPending}
                onClick={() => review.mutate({ bankId: b.id, approve: true })}
              >
                Approve
              </Button>
            </>
          ) : null}
        </Card>
      ))}
      <p className="text-xs text-text-muted">
        A change asked for after onboarding is paid to only once approved: confirm it with the
        creator (a call or a message from their known number) before approving.
      </p>
    </div>
  );
}

function PayoutModal({
  id,
  amountPaise,
  onClose,
  onDone,
}: {
  id: string;
  amountPaise: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [payee, setPayee] = useState<Record<string, string | null> | null>(null);
  const reveal = useMutation({
    mutationFn: () => api<Record<string, string | null>>(`/creators/${id}/payee`),
    onSuccess: setPayee,
  });
  const record = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/creators/${id}/payouts`, { method: "POST", body }),
    onSuccess: onDone,
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    record.mutate({
      method: form.get("method"),
      reference: String(form.get("reference") ?? "").trim(),
      paidOn: form.get("paidOn"),
      note: String(form.get("note") ?? "").trim() || null,
      ignoreMinimum: form.get("ignoreMinimum") === "on",
    });
  }
  return (
    <Modal
      size="md"
      title={`Pay ${rupees(amountPaise)}`}
      subtitle="Transfer it first (bank or UPI), then record it here with the reference."
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={record.error ?? reveal.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="payout" variant="primary" disabled={record.isPending}>
            Record payout
          </Button>
        </>
      }
    >
      <div className="mb-4 rounded-lg border border-border bg-surface-muted/50 p-3">
        {payee ? (
          <Details
            columns={2}
            items={[
              { label: "Name", value: payee.holderName },
              {
                label: "Account",
                value: payee.accountNumber ? (
                  <span className="font-mono">{payee.accountNumber}</span>
                ) : null,
              },
              { label: "IFSC", value: payee.ifsc },
              { label: "UPI", value: payee.upiId },
            ]}
          />
        ) : (
          <Button onClick={() => reveal.mutate()} disabled={reveal.isPending}>
            <Eye size={15} aria-hidden /> Show bank details (logged)
          </Button>
        )}
      </div>
      <form id="payout" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Method</Label>
          <Select name="method" defaultValue="BANK">
            <option value="BANK">Bank transfer</option>
            <option value="UPI">UPI</option>
            <option value="OTHER">Other</option>
          </Select>
        </label>
        <label>
          <Label>Paid on</Label>
          <Input
            name="paidOn"
            type="date"
            required
            defaultValue={new Date().toISOString().slice(0, 10)}
          />
        </label>
        <label className="sm:col-span-2">
          <Label hint="UTR or UPI reference">Reference</Label>
          <Input name="reference" required minLength={4} maxLength={60} className="font-mono" />
        </label>
        <label className="sm:col-span-2">
          <Label>Note</Label>
          <Textarea name="note" rows={2} />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="ignoreMinimum" /> Pay even if below the minimum payout
        </label>
        <p className="text-xs text-text-muted sm:col-span-2">
          This settles every earning that is payable right now (adjustments included).
        </p>
      </form>
    </Modal>
  );
}

function EditModal({
  creator,
  onClose,
  onDone,
}: {
  creator: Creator;
  onClose: () => void;
  onDone: () => void;
}) {
  const offers = useOfferOptions();
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/creators/${creator.id}`, { method: "PATCH", body }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const paise = (key: string) => Math.round(Number(value(key) || 0) * 100);
    save.mutate({
      name: value("name"),
      code: value("code"),
      channelUrl: value("channelUrl") || null,
      offerId: value("offerId") || null,
      signupRatePaise: paise("signupRate"),
      proRatePaise: paise("proRate"),
      notes: value("notes") || null,
      ...(creator.status !== "INVITED" && value("status") !== creator.status
        ? { status: value("status") }
        : {}),
    });
  }
  return (
    <Modal
      size="md"
      title={`Edit ${creator.name}`}
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={save.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="edit-creator" variant="primary" disabled={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="edit-creator" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Name</Label>
          <Input name="name" required defaultValue={creator.name} />
        </label>
        <label>
          <Label hint="old links stop working">Code</Label>
          <Input name="code" required defaultValue={creator.code} className="font-mono uppercase" />
        </label>
        <label className="sm:col-span-2">
          <Label>Channel link</Label>
          <Input name="channelUrl" type="url" defaultValue={creator.channelUrl ?? ""} />
        </label>
        <label className="sm:col-span-2">
          <Label>Student price</Label>
          <Select name="offerId" defaultValue={creator.offerId ?? ""}>
            <option value="">No discount (credit only)</option>
            {offers.data?.map((o) => (
              <option key={o.id} value={o.id}>
                {offerOptionLabel(o)}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label hint="₹, from now on">Per qualified signup</Label>
          <Input
            name="signupRate"
            type="number"
            min="0"
            step="0.5"
            defaultValue={creator.signupRatePaise / 100}
          />
        </label>
        <label>
          <Label hint="₹, from now on">Per Pro purchase</Label>
          <Input
            name="proRate"
            type="number"
            min="0"
            step="0.5"
            defaultValue={creator.proRatePaise / 100}
          />
        </label>
        {creator.status !== "INVITED" ? (
          <label>
            <Label>Status</Label>
            <Select name="status" defaultValue={creator.status}>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused (code stops working)</option>
              <option value="ENDED">Ended</option>
            </Select>
          </label>
        ) : null}
        <label className="sm:col-span-2">
          <Label>Notes</Label>
          <Textarea name="notes" rows={3} defaultValue={creator.notes ?? ""} />
        </label>
      </form>
    </Modal>
  );
}

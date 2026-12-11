"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Settings2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { StatStrip } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import { CopyButton, offerOptionLabel, useOfferOptions } from "@/components/creator-bits";
import { api } from "@/lib/api";
import { rupees, STATUS_TONE, thisMonth, type Creator, type CreatorTotals } from "@/lib/creators";

type Row = Creator & { totals: CreatorTotals; pendingBankChanges: number };
const col = columnHelper<Row>();

/**
 * Creators we collaborate with: each has a code (and a link carrying it) that lowers the Pro
 * price and credits the students it brings. They earn a fixed amount per qualified signup and
 * per Pro purchase; this page shows what is owed and paid. Open a creator for the details.
 */
export default function CreatorsPage() {
  const router = useRouter();
  const [month, setMonth] = useState(thisMonth);
  const [adding, setAdding] = useState(false);
  const [rules, setRules] = useState(false);
  const creators = useQuery({
    queryKey: ["creators", month],
    queryFn: () => api<{ month: string; creators: Row[] }>(`/creators?month=${month}`),
  });
  const list = useMemo(() => creators.data?.creators ?? [], [creators.data]);
  const sum = (key: keyof CreatorTotals) => list.reduce((n, c) => n + (c.totals?.[key] ?? 0), 0);

  const columns = useMemo<DataTableColumn<Row>[]>(
    () => [
      col.accessor("name", {
        header: "Creator",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.name}</p>
            <p className="font-mono text-xs text-text-muted">{row.original.code}</p>
          </div>
        ),
      }),
      col.accessor((c) => c.status.toLowerCase(), {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            <Badge tone={STATUS_TONE[row.original.status]}>
              {row.original.status.toLowerCase()}
            </Badge>
            {row.original.pendingBankChanges ? <Badge tone="warn">bank change</Badge> : null}
          </div>
        ),
      }),
      col.accessor((c) => c.totals?.students ?? 0, {
        id: "students",
        header: "Students",
        meta: { align: "end" },
        cell: ({ row }) => (
          <span
            title={`${row.original.totals.confirmed} by link or code, ${row.original.totals.selfReported} said so, ${row.original.totals.clickMatched} probable`}
          >
            {row.original.totals.students}
          </span>
        ),
      }),
      col.accessor((c) => c.totals?.pro ?? 0, { id: "pro", header: "Pro", meta: { align: "end" } }),
      col.accessor((c) => c.totals?.newStudents ?? 0, {
        id: "new",
        header: "New (month)",
        meta: { align: "end" },
      }),
      col.accessor((c) => c.totals?.pendingPaise ?? 0, {
        id: "pending",
        header: "On hold",
        meta: { align: "end", csv: (v) => Number(v) / 100 },
        cell: ({ getValue }) => <span className="text-text-muted">{rupees(getValue())}</span>,
      }),
      col.accessor((c) => c.totals?.payablePaise ?? 0, {
        id: "payable",
        header: "To pay",
        meta: { align: "end", csv: (v) => Number(v) / 100 },
        cell: ({ getValue }) => <span className="font-semibold">{rupees(getValue())}</span>,
      }),
      col.accessor((c) => c.totals?.settledPaise ?? 0, {
        id: "settled",
        header: "Paid",
        meta: { align: "end", csv: (v) => Number(v) / 100 },
        cell: ({ getValue }) => rupees(getValue()),
      }),
      col.accessor((c) => `${c.signupRatePaise / 100}/${c.proRatePaise / 100}`, {
        id: "rates",
        header: "₹ signup / Pro",
        meta: { align: "end" },
      }),
      col.display({
        id: "link",
        header: "Link",
        cell: ({ row }) => (
          <CopyButton value={row.original.link} label={`Copy ${row.original.name}'s link`} />
        ),
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Creators"
        description="Each creator has a code and a link that carries it. Students who install through the link, type the code, or pick the creator when the app asks where they heard of us are credited to them. Open a creator for students, earnings and payouts."
        actions={
          <>
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="w-40"
              aria-label="Month"
            />
            <Button onClick={() => setRules(true)}>
              <Settings2 size={16} aria-hidden />
              Rules
            </Button>
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus size={16} aria-hidden />
              New creator
            </Button>
          </>
        }
      />
      <StatStrip
        items={[
          {
            label: "Creators",
            value: list.length,
            hint: `${list.filter((c) => c.status === "ACTIVE").length} active, ${list.filter((c) => c.status === "INVITED").length} invited`,
          },
          {
            label: "Students",
            value: sum("students"),
            hint: `${sum("newStudents")} new in ${month}`,
            tone: "good",
          },
          { label: "Pro", value: sum("pro"), hint: `${sum("newPro")} new in ${month}` },
          { label: "On hold", value: rupees(sum("pendingPaise")), hint: "Pro refund hold" },
          {
            label: "To pay",
            value: rupees(sum("payablePaise")),
            hint: "payable now",
            tone: sum("payablePaise") > 0 ? "warn" : undefined,
          },
          {
            label: "Paid",
            value: rupees(sum("settledPaise")),
            hint: `${sum("settledStudents")} students settled`,
          },
        ]}
      />
      <DataTable
        tableId="creators-v2"
        columns={columns}
        data={list}
        getRowId={(c) => c.id}
        onRowClick={(c) => router.push(`/creators/${c.id}`)}
        rowLabel={(c) => c.name}
        rowClassName={(c) =>
          c.status === "ENDED" || c.status === "PAUSED" ? "opacity-60" : undefined
        }
        initialSorting={[{ id: "payable", desc: true }]}
        searchPlaceholder="Search creators"
        isLoading={creators.isLoading}
        error={creators.error}
        onRetry={() => void creators.refetch()}
        exportName={`creators-${month}`}
        empty={{
          title: "No creators yet",
          description: "Add a creator: you get an onboarding link to send them.",
        }}
      />
      {adding ? <NewCreatorModal onClose={() => setAdding(false)} /> : null}
      {rules ? <CreatorRulesModal onClose={() => setRules(false)} /> : null}
    </>
  );
}

function NewCreatorModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const offers = useOfferOptions();
  const [invite, setInvite] = useState<{ url: string; name: string; id: string } | null>(null);
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ creator: Creator; inviteUrl: string }>("/creators", { method: "POST", body }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["creators"] });
      setInvite({ url: result.inviteUrl, name: result.creator.name, id: result.creator.id });
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const paise = (key: string) => Math.round(Number(value(key) || 0) * 100);
    create.mutate({
      name: value("name"),
      code: value("code"),
      channelUrl: value("channelUrl") || null,
      email: value("email") || null,
      phone: value("phone") ? `+91${value("phone").replace(/\D/g, "").slice(-10)}` : null,
      offerId: value("offerId") || null,
      signupRatePaise: paise("signupRate"),
      proRatePaise: paise("proRate"),
      notes: value("notes") || null,
      isListed: form.get("isListed") === "on",
    });
  }
  if (invite)
    return (
      <Modal
        size="md"
        title="Send this link"
        subtitle={`${invite.name} finishes onboarding with it`}
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <p className="mb-3 text-sm text-text-muted">
          The creator opens it, signs in with their email, fills in their details and bank account,
          and accepts the Creator Terms. It works once and expires in 7 days; you can make a new one
          from the creator’s page. Their code starts working once they finish.
        </p>
        <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2">
          <code className="min-w-0 flex-1 truncate text-sm">{invite.url}</code>
          <CopyButton value={invite.url} label="Copy the onboarding link" />
        </div>
      </Modal>
    );
  return (
    <Modal
      size="md"
      title="New creator"
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={create.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-creator" variant="primary" disabled={create.isPending}>
            Create and get link
          </Button>
        </>
      }
    >
      <form id="new-creator" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label hint="shown to students">Name</Label>
          <Input name="name" required minLength={2} placeholder="Asha Study Channel" />
        </label>
        <label>
          <Label hint="3–24 letters or digits">Code</Label>
          <Input
            name="code"
            required
            pattern="[A-Za-z0-9][A-Za-z0-9\-]{2,23}"
            placeholder="ASHA"
            className="font-mono uppercase"
          />
        </label>
        <label className="sm:col-span-2">
          <Label>Channel link</Label>
          <Input name="channelUrl" type="url" placeholder="https://youtube.com/@…" />
        </label>
        <label>
          <Label>Email</Label>
          <Input name="email" type="email" />
        </label>
        <label>
          <Label hint="10 digits">Mobile</Label>
          <Input name="phone" inputMode="numeric" pattern="[0-9 +]{10,14}" />
        </label>
        <label className="sm:col-span-2">
          <Label hint="the price their code unlocks">Student price</Label>
          <Select name="offerId" defaultValue="">
            <option value="">No discount (credit only)</option>
            {offers.data?.map((o) => (
              <option key={o.id} value={o.id}>
                {offerOptionLabel(o)}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label hint="₹">Per qualified signup</Label>
          <Input name="signupRate" type="number" min="0" step="0.5" defaultValue="5" required />
        </label>
        <label>
          <Label hint="₹">Per Pro purchase</Label>
          <Input name="proRate" type="number" min="0" step="0.5" defaultValue="30" required />
        </label>
        <label className="sm:col-span-2">
          <Label hint="staff only">Notes</Label>
          <Textarea name="notes" rows={2} />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="isListed" defaultChecked /> List in the app’s “Where did you
          hear about us?” question
        </label>
      </form>
    </Modal>
  );
}

interface Policy {
  discounts: Record<string, number | boolean>;
  creators: {
    signupQualifyDays: number;
    proHoldDays: number;
    minPayoutPaise: number;
    clickMatchHours: number;
    pay: {
      SELF_REPORT: { signup: boolean; pro: boolean };
      CLICK_MATCH: { signup: boolean; pro: boolean };
    };
  };
}

/** When earnings count and what weaker kinds of credit pay. */
function CreatorRulesModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const policy = useQuery({
    queryKey: ["referral-policy"],
    queryFn: () => api<Policy>("/referral-policy"),
  });
  const save = useMutation({
    mutationFn: (body: Policy) => api("/referral-policy", { method: "PUT", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["referral-policy"] });
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!policy.data) return;
    const form = new FormData(event.currentTarget);
    const n = (key: string) => Number(form.get(key));
    const on = (key: string) => form.get(key) === "on";
    save.mutate({
      ...policy.data,
      creators: {
        signupQualifyDays: n("signupQualifyDays"),
        proHoldDays: n("proHoldDays"),
        minPayoutPaise: Math.round(n("minPayout") * 100),
        clickMatchHours: n("clickMatchHours"),
        pay: {
          SELF_REPORT: { signup: on("selfSignup"), pro: on("selfPro") },
          CLICK_MATCH: { signup: on("clickSignup"), pro: on("clickPro") },
        },
      },
    });
  }
  const c = policy.data?.creators;
  return (
    <Modal
      size="md"
      title="Creator rules"
      subtitle="Apply to all creators from now on; earnings already made don't change."
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={save.error ?? policy.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form="creator-rules"
            variant="primary"
            disabled={!c || save.isPending}
          >
            Save
          </Button>
        </>
      }
    >
      {c ? (
        <form id="creator-rules" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <label>
            <Label hint="days after signup">Signup counts if they practise within</Label>
            <Input
              name="signupQualifyDays"
              type="number"
              min="1"
              max="60"
              defaultValue={c.signupQualifyDays}
            />
          </label>
          <label>
            <Label hint="days">Pro earning hold (refunds)</Label>
            <Input name="proHoldDays" type="number" min="0" max="90" defaultValue={c.proHoldDays} />
          </label>
          <label>
            <Label hint="₹">Minimum payout</Label>
            <Input
              name="minPayout"
              type="number"
              min="0"
              step="1"
              defaultValue={c.minPayoutPaise / 100}
            />
          </label>
          <label>
            <Label hint="hours">Link tap matches an install within</Label>
            <Input
              name="clickMatchHours"
              type="number"
              min="1"
              max="168"
              defaultValue={c.clickMatchHours}
            />
          </label>
          <fieldset className="sm:col-span-2">
            <Label>Students who said they came from the creator (no link or code)</Label>
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="selfSignup"
                  defaultChecked={c.pay.SELF_REPORT.signup}
                />{" "}
                pay for signup
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="selfPro" defaultChecked={c.pay.SELF_REPORT.pro} /> pay
                for Pro
              </label>
            </div>
          </fieldset>
          <fieldset className="sm:col-span-2">
            <Label>Probable (link tapped, install matched by network and phone)</Label>
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="clickSignup"
                  defaultChecked={c.pay.CLICK_MATCH.signup}
                />{" "}
                pay for signup
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="clickPro" defaultChecked={c.pay.CLICK_MATCH.pro} /> pay
                for Pro
              </label>
            </div>
          </fieldset>
          <p className="text-xs text-text-muted sm:col-span-2">
            Students credited by the creator’s link, code or by staff are always paid for. A signup
            counts once: a real account with a mobile number that practised in time. Pro counts for
            the student’s first Pro purchase.
          </p>
        </form>
      ) : null}
    </Modal>
  );
}

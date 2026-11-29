"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Progress, Section, StatStrip, useNow } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Toggle,
} from "@/components/ui";
import { api } from "@/lib/api";

interface Coupon {
  id: string;
  code: string;
  kind: "PLAY_OFFER" | "FREE_DAYS";
  grantTier: "BASIC" | "PRO" | null;
  grantDays: number | null;
  maxRedemptions: number | null;
  perUserLimit: number;
  redemptionCount: number;
  eligibility: Record<string, unknown> | null;
  validFrom: string | null;
  validUntil: string | null;
  isActive: boolean;
  creator: { id: string; name: string } | null;
  offer: { id: string; playOfferId: string; labelEn: string; plan: { code: string } } | null;
}
interface PlanOffers {
  id: string;
  code: string;
  offers: Array<{ id: string; playOfferId: string; labelEn: string }>;
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN") : null);

function describeRules(rules: Record<string, unknown> | null) {
  if (!rules) return [];
  const out: string[] = [];
  if (rules.newUsersWithinDays)
    out.push(`joined in the last ${String(rules.newUsersWithinDays)} days`);
  if (rules.noPriorPurchase) out.push("never paid");
  if (rules.lapsedOnly) out.push("lapsed subscribers");
  if (Array.isArray(rules.examPaperIds)) out.push(`${rules.examPaperIds.length} exam paper(s)`);
  if (Array.isArray(rules.districtIds)) out.push(`${rules.districtIds.length} district(s)`);
  return out;
}

const gives = (c: Coupon) =>
  c.kind === "FREE_DAYS"
    ? `${c.grantDays} days of ${c.grantTier?.toLowerCase()}`
    : `${c.offer?.plan.code ?? "?"} · ${c.offer?.labelEn ?? "offer"}`;

type View = "all" | "active" | "creator" | "ended";
const col = columnHelper<Coupon>();

/** Codes students type in the app: a Play offer at checkout, or free days of a tier. */
export default function CouponsPage() {
  const queryClient = useQueryClient();
  const now = useNow();
  const coupons = useQuery({ queryKey: ["coupons"], queryFn: () => api<Coupon[]>("/coupons") });
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<View>("all");
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/coupons/${id}`, { method: "PATCH", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["coupons"] }),
  });
  const rows = useMemo(() => coupons.data ?? [], [coupons.data]);
  const selected = rows.find((c) => c.id === openId) ?? null;
  const ended = (c: Coupon) =>
    (c.validUntil !== null && Date.parse(c.validUntil) < now) ||
    (c.maxRedemptions !== null && c.redemptionCount >= c.maxRedemptions);
  const tests: Record<View, (c: Coupon) => boolean> = {
    all: () => true,
    active: (c) => c.isActive && !ended(c),
    creator: (c) => c.creator !== null,
    ended,
  };
  const stat = (label: string, target: View, hint: string, tone?: "good" | "warn") => {
    const value = rows.filter(tests[target]).length;
    return {
      label,
      value,
      hint,
      tone: value ? tone : undefined,
      active: view === target,
      onClick: () => setView(view === target ? "all" : target),
    };
  };

  const columns = useMemo<DataTableColumn<Coupon>[]>(
    () => [
      col.accessor("code", {
        header: "Code",
        meta: { alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-mono font-semibold">{getValue()}</span>,
      }),
      col.accessor((c) => (c.kind === "FREE_DAYS" ? "Free days" : "Play offer"), {
        id: "kind",
        header: "Type",
        meta: { filter: "select" },
      }),
      col.accessor(gives, { id: "gives", header: "Gives" }),
      col.accessor((c) => c.creator?.name ?? "None", {
        id: "creator",
        header: "Creator",
        meta: { filter: "select" },
      }),
      col.accessor("redemptionCount", {
        header: "Used",
        meta: { align: "end" },
        cell: ({ row }) =>
          row.original.maxRedemptions ? (
            <div className="flex items-center justify-end gap-2">
              <span className="tabular-nums">
                {row.original.redemptionCount}/{row.original.maxRedemptions}
              </span>
              <div className="w-20">
                <Progress
                  value={row.original.redemptionCount}
                  max={row.original.maxRedemptions}
                  tone="accent"
                  showText={false}
                />
              </div>
            </div>
          ) : (
            <span className="tabular-nums">{row.original.redemptionCount}</span>
          ),
      }),
      col.accessor((c) => c.validUntil ?? "", {
        id: "until",
        header: "Valid until",
        cell: ({ row }) =>
          day(row.original.validUntil) ?? <span className="text-text-muted">no end</span>,
      }),
      col.accessor((c) => describeRules(c.eligibility).join(", ") || "Everyone", {
        id: "who",
        header: "Who can use it",
        cell: ({ getValue }) => <span className="text-xs text-text-muted">{getValue()}</span>,
      }),
      col.accessor((c) => (c.isActive ? "On" : "Off"), {
        id: "active",
        header: "On",
        meta: { filter: "select", align: "center" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isActive}
            label={`${row.original.code} on`}
            disabled={patch.isPending}
            onChange={(isActive) => patch.mutate({ id: row.original.id, body: { isActive } })}
          />
        ),
      }),
    ],
    [patch],
  );

  return (
    <>
      <PageHeader
        title="Coupons"
        description="Codes students enter on the Plans screen. A Play-offer code unlocks that offer at checkout (the discount itself is set in Play Console); a free-days code grants a tier at once. Codes linked to a creator credit the creator."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            New coupon
          </Button>
        }
      />
      <StatStrip
        items={[
          stat("Usable now", "active", "switched on and not used up", "good"),
          {
            label: "Redemptions",
            value: rows.reduce((n, c) => n + c.redemptionCount, 0),
            hint: "across every code",
          },
          stat("Creator codes", "creator", "credit a creator"),
          stat("Ended", "ended", "expired or used up", "warn"),
        ]}
      />
      <ErrorNote error={patch.error} />
      <DataTable
        tableId="coupons"
        columns={columns}
        data={rows.filter(tests[view])}
        getRowId={(c) => c.id}
        onRowClick={(c) => setOpenId(c.id)}
        rowLabel={(c) => c.code}
        rowClassName={(c) => (c.isActive && !ended(c) ? undefined : "opacity-60")}
        searchPlaceholder="Search codes"
        isLoading={coupons.isLoading}
        error={coupons.error}
        onRetry={() => void coupons.refetch()}
        exportName="coupons"
        empty={{ title: view === "all" ? "No coupons yet" : "No coupons in this view" }}
      />
      {selected ? (
        <Modal
          size="md"
          title={<span className="font-mono">{selected.code}</span>}
          subtitle={gives(selected)}
          badges={
            <Badge tone={selected.isActive && !ended(selected) ? "good" : "neutral"}>
              {ended(selected) ? "ended" : selected.isActive ? "on" : "off"}
            </Badge>
          }
          onClose={() => setOpenId(null)}
          footer={
            <Button
              variant={selected.isActive ? "danger" : "primary"}
              disabled={patch.isPending}
              onClick={() =>
                patch.mutate({ id: selected.id, body: { isActive: !selected.isActive } })
              }
            >
              {selected.isActive ? "Turn off" : "Turn on"}
            </Button>
          }
        >
          <Section title="Use">
            <Details
              columns={2}
              items={[
                {
                  label: "Used",
                  value: `${selected.redemptionCount}${selected.maxRedemptions ? ` of ${selected.maxRedemptions}` : " (no limit)"}`,
                },
                { label: "Per student", value: selected.perUserLimit },
                { label: "Valid from", value: day(selected.validFrom) ?? "now" },
                { label: "Valid until", value: day(selected.validUntil) ?? "no end" },
                { label: "Creator", value: selected.creator?.name ?? "None" },
                {
                  label: "Play offer",
                  value: selected.offer ? selected.offer.playOfferId : "—",
                },
              ]}
            />
          </Section>
          <Section title="Who can use it">
            {describeRules(selected.eligibility).length ? (
              <ul className="list-disc pl-5 text-sm">
                {describeRules(selected.eligibility).map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-muted">Every student.</p>
            )}
          </Section>
        </Modal>
      ) : null}
      {adding ? <NewCouponModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function NewCouponModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<PlanOffers[]>("/plans") });
  const creators = useQuery({
    queryKey: ["creators"],
    queryFn: () => api<{ creators: Array<{ id: string; name: string }> }>("/creators"),
  });
  const [kind, setKind] = useState<"PLAY_OFFER" | "FREE_DAYS">("FREE_DAYS");
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/coupons", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["coupons"] });
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const num = (key: string) => (text(form, key) ? Number(text(form, key)) : null);
    const date = (key: string) =>
      text(form, key) ? new Date(text(form, key)).toISOString() : null;
    const rules: Record<string, unknown> = {};
    if (num("newUsersWithinDays")) rules.newUsersWithinDays = num("newUsersWithinDays");
    if (form.get("noPriorPurchase") === "on") rules.noPriorPurchase = true;
    if (form.get("lapsedOnly") === "on") rules.lapsedOnly = true;
    create.mutate({
      code: text(form, "code"),
      kind,
      ...(kind === "PLAY_OFFER"
        ? { offerId: text(form, "offerId") || null }
        : { grantTier: text(form, "grantTier"), grantDays: num("grantDays") }),
      creatorId: text(form, "creatorId") || null,
      maxRedemptions: num("maxRedemptions"),
      perUserLimit: num("perUserLimit") ?? 1,
      eligibility: Object.keys(rules).length ? rules : null,
      validFrom: date("validFrom"),
      validUntil: date("validUntil"),
    });
  }

  const offers = plans.data?.flatMap((p) => p.offers.map((o) => ({ ...o, plan: p.code }))) ?? [];

  return (
    <Modal
      size="lg"
      title="New coupon"
      subtitle="The code works as soon as it's created, within its dates."
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={create.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-coupon" variant="primary" disabled={create.isPending}>
            Create coupon
          </Button>
        </>
      }
    >
      <form id="new-coupon" onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <label>
          <Label hint="3–24 letters or digits">Code</Label>
          <Input name="code" required className="uppercase" />
        </label>
        <label>
          <Label>Gives</Label>
          <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="FREE_DAYS">Free days of a tier</option>
            <option value="PLAY_OFFER">A Play offer at checkout</option>
          </Select>
        </label>
        {kind === "PLAY_OFFER" ? (
          <label>
            <Label>Offer</Label>
            <Select name="offerId" required defaultValue="">
              <option value="" disabled>
                Choose…
              </option>
              {offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.plan} · {o.labelEn} ({o.playOfferId})
                </option>
              ))}
            </Select>
          </label>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <label>
              <Label>Tier</Label>
              <Select name="grantTier" defaultValue="PRO">
                <option value="BASIC">Basic</option>
                <option value="PRO">Pro</option>
              </Select>
            </label>
            <label>
              <Label>Days</Label>
              <Input name="grantDays" type="number" min="1" max="365" required defaultValue="7" />
            </label>
          </div>
        )}
        <label>
          <Label>Creator</Label>
          <Select name="creatorId" defaultValue="">
            <option value="">None</option>
            {creators.data?.creators.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label hint="empty = no limit">Total uses</Label>
          <Input name="maxRedemptions" type="number" min="1" />
        </label>
        <label>
          <Label>Uses per student</Label>
          <Input name="perUserLimit" type="number" min="1" max="10" defaultValue="1" />
        </label>
        <label>
          <Label>Valid from</Label>
          <Input name="validFrom" type="datetime-local" />
        </label>
        <label>
          <Label>Valid until</Label>
          <Input name="validUntil" type="datetime-local" />
        </label>
        <label>
          <Label hint="optional">Only accounts newer than (days)</Label>
          <Input name="newUsersWithinDays" type="number" min="1" max="365" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="noPriorPurchase" /> Only students who never paid
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="lapsedOnly" /> Only lapsed subscribers (win-back)
        </label>
      </form>
    </Modal>
  );
}

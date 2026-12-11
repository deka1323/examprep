"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, Tabs } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  Card,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Toggle,
} from "@/components/ui";
import { api } from "@/lib/api";

type Tier = "FREE" | "BASIC" | "PRO";
interface Limits {
  dailyQuestions: number | null;
  studyOneTopic: boolean;
  notesOneSubject: boolean;
  switchAfterDays: number;
  mockTests: boolean;
  progress: boolean;
  quizCreatesPerDay: number | null;
  quizCreatesPerWeek: number | null;
  quizzesPerWeek: number | null;
  ads: boolean;
}
/** The two plans sold: Basic is the free tier. BASIC is a retired tier kept for old grants. */
const SHOWN_TIERS = [
  ["FREE", "Basic (free)"],
  ["PRO", "Pro"],
] as const;
const NUMBER_ROWS = [
  ["dailyQuestions", "Daily practice questions a day", "empty = unlimited"],
  ["quizCreatesPerDay", "Quizzes created a day", "live quizzes and challenges; empty = unlimited"],
  ["quizCreatesPerWeek", "Quizzes created a week", "Monday to Sunday; empty = unlimited"],
  ["quizzesPerWeek", "Quizzes a week in total", "created + joined; empty = unlimited"],
  ["switchAfterDays", "Days before the free topic or subject can change", ""],
] as const;
const BOOLEAN_ROWS = [
  ["studyOneTopic", "Study: one topic per subject only"],
  ["notesOneSubject", "Notes: one subject only"],
  ["mockTests", "Mock tests"],
  ["progress", "Progress analysis"],
  ["ads", "Shows ads"],
] as const;
interface Offer {
  id: string;
  playOfferId: string;
  kind: string;
  labelEn: string;
  labelAs: string | null;
  discountPct: number | null;
  freeDays: number | null;
  pricePaise: number | null;
  isAutoApplied: boolean;
  validFrom: string | null;
  validUntil: string | null;
  isActive: boolean;
}
interface Plan {
  id: string;
  code: string;
  nameEn: string;
  nameAs: string | null;
  tier: "BASIC" | "PRO";
  scope: "SINGLE_EXAM" | "ALL_EXAMS";
  billing: "SUBSCRIPTION" | "EXAM_PASS";
  playProductId: string;
  playBasePlanId: string | null;
  examPaper: { id: string; nameEn: string } | null;
  displayPricePaise: number;
  features: Array<{ en: string; as: string | null }>;
  isActive: boolean;
  sortOrder: number;
  offers: Offer[];
  _count: { purchases: number };
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const orNull = (value: string) => value || null;

const scopeLabel = (p: Plan) => (p.scope === "ALL_EXAMS" ? "All exams" : "Main exam");
const billingLabel = (p: Plan) => (p.billing === "SUBSCRIPTION" ? "Subscription" : "Exam pass");
const col = columnHelper<Plan>();

export default function PlansPage() {
  const queryClient = useQueryClient();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["plans"] });
  const [tab, setTab] = useState<"plans" | "tiers" | "signup">("plans");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/plans/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const rows = useMemo(() => plans.data ?? [], [plans.data]);
  const selected = rows.find((p) => p.id === openId) ?? null;
  const onSale = rows.filter((p) => p.isActive);

  const columns = useMemo<DataTableColumn<Plan>[]>(
    () => [
      col.accessor("nameEn", {
        header: "Plan",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.nameEn}</p>
            <p className="text-xs text-text-muted">{row.original.code}</p>
          </div>
        ),
      }),
      col.accessor("tier", {
        header: "Tier",
        meta: { filter: "select" },
        cell: ({ getValue }) => (
          <Badge tone={getValue() === "PRO" ? "accent" : "neutral"}>
            {getValue().toLowerCase()}
          </Badge>
        ),
      }),
      col.accessor(scopeLabel, { id: "scope", header: "Covers", meta: { filter: "select" } }),
      col.accessor(billingLabel, { id: "billing", header: "Billing", meta: { filter: "select" } }),
      col.accessor("displayPricePaise", {
        header: "Price",
        meta: { align: "end", csv: (v) => Number(v) / 100 },
        cell: ({ getValue }) => rupees(getValue()),
      }),
      col.accessor((p) => p.offers.filter((o) => o.isActive).length, {
        id: "offers",
        header: "Live offers",
        meta: { align: "end" },
      }),
      col.accessor((p) => p._count.purchases, {
        id: "purchases",
        header: "Purchases",
        meta: { align: "end" },
      }),
      col.accessor((p) => (p.isActive ? "On sale" : "Off sale"), {
        id: "active",
        header: "On sale",
        meta: { filter: "select", align: "center" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isActive}
            label={`${row.original.nameEn} on sale`}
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
        title="Plans"
        description="What students can buy through Google Play. Create each product (and its base plans and offers) in Play Console first, then add it here with the same ids. Prices shown in the app come from Play; the price here is only a fallback."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            New plan
          </Button>
        }
      />
      <StatStrip
        items={[
          {
            label: "On sale",
            value: onSale.length,
            hint: `of ${rows.length} plans`,
            tone: rows.length && !onSale.length ? "bad" : "good",
          },
          {
            label: "Live offers",
            value: rows.reduce((n, p) => n + p.offers.filter((o) => o.isActive).length, 0),
            hint: "Play offers switched on",
          },
          {
            label: "Purchases",
            value: rows.reduce((n, p) => n + p._count.purchases, 0),
            hint: "all time",
          },
        ]}
      />
      <Tabs
        label="Plans"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "plans", label: "Plans", count: rows.length },
          { id: "tiers", label: "What each tier gets" },
          { id: "signup", label: "Sign-up asks" },
        ]}
      />
      <ErrorNote error={patch.error} />
      {tab === "plans" ? (
        <DataTable
          tableId="plans"
          columns={columns}
          data={rows}
          getRowId={(p) => p.id}
          onRowClick={(p) => setOpenId(p.id)}
          rowLabel={(p) => p.nameEn}
          rowClassName={(p) => (p.isActive ? undefined : "opacity-60")}
          searchPlaceholder="Search plans"
          isLoading={plans.isLoading}
          error={plans.error}
          onRetry={() => void plans.refetch()}
          empty={{ title: "No plans yet", description: "Students see the free tier only." }}
        />
      ) : tab === "tiers" ? (
        <TierLimits />
      ) : (
        <SignupAsks />
      )}
      {selected ? (
        <Modal
          size="lg"
          title={selected.nameEn}
          subtitle={
            selected.nameAs ? (
              <span className="font-assamese">{selected.nameAs}</span>
            ) : (
              selected.code
            )
          }
          badges={
            <>
              <Badge tone={selected.tier === "PRO" ? "accent" : "neutral"}>
                {selected.tier.toLowerCase()}
              </Badge>
              <Badge tone={selected.isActive ? "good" : "neutral"}>
                {selected.isActive ? "on sale" : "off sale"}
              </Badge>
            </>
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
              {selected.isActive ? "Stop selling" : "Start selling"}
            </Button>
          }
        >
          <Section title="Plan">
            <Details
              items={[
                { label: "Code", value: selected.code },
                { label: "Covers", value: scopeLabel(selected) },
                { label: "Billing", value: billingLabel(selected) },
                { label: "Fallback price", value: rupees(selected.displayPricePaise) },
                { label: "Play product", value: selected.playProductId },
                { label: "Play base plan", value: selected.playBasePlanId ?? "—" },
                { label: "Purchases", value: selected._count.purchases },
              ]}
            />
          </Section>
          <Section title="Features">
            {selected.features.length ? (
              <ul className="list-disc pl-5 text-sm">
                {selected.features.map((f) => (
                  <li key={f.en}>
                    {f.en}
                    {f.as ? <span className="font-assamese text-text-muted"> · {f.as}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-muted">No features listed.</p>
            )}
          </Section>
          {selected.billing === "SUBSCRIPTION" ? (
            <Offers plan={selected} onChange={refresh} />
          ) : null}
        </Modal>
      ) : null}
      {adding ? <NewPlanModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function NewPlanModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/plans", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["plans"] });
      onClose();
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const billing = text(form, "billing");
    create.mutate({
      code: text(form, "code"),
      nameEn: text(form, "nameEn"),
      nameAs: orNull(text(form, "nameAs")),
      tier: text(form, "tier"),
      scope: text(form, "scope"),
      billing,
      playProductId: text(form, "playProductId"),
      playBasePlanId: billing === "SUBSCRIPTION" ? orNull(text(form, "playBasePlanId")) : null,
      displayPricePaise: Math.round(Number(text(form, "price")) * 100),
      features: text(form, "features")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [en, as] = line.split("|").map((part) => part.trim());
          return { en: en!, as: as || null };
        }),
    });
  }

  return (
    <Modal
      title="New plan"
      subtitle="Use the same ids as in Play Console. The plan starts off sale until you switch it on."
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={create.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-plan" variant="primary" disabled={create.isPending}>
            Create plan
          </Button>
        </>
      }
    >
      <form id="new-plan" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label hint="e.g. pro-monthly">Code</Label>
          <Input name="code" required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        </label>
        <label>
          <Label>Price (₹, fallback)</Label>
          <Input name="price" type="number" min="0" step="1" required />
        </label>
        <label>
          <Label>Name (English)</Label>
          <Input name="nameEn" required />
        </label>
        <label>
          <Label>Name (Assamese)</Label>
          <Input name="nameAs" lang="as" className="font-assamese" />
        </label>
        <label>
          <Label>Tier</Label>
          <Select name="tier" defaultValue="PRO">
            <option value="BASIC">Basic</option>
            <option value="PRO">Pro</option>
          </Select>
        </label>
        <label>
          <Label>Covers</Label>
          <Select name="scope" defaultValue="ALL_EXAMS">
            <option value="ALL_EXAMS">All exams</option>
            <option value="SINGLE_EXAM">The student&apos;s main exam</option>
          </Select>
        </label>
        <label>
          <Label>Billing</Label>
          <Select name="billing" defaultValue="SUBSCRIPTION">
            <option value="SUBSCRIPTION">Subscription (renews)</option>
            <option value="EXAM_PASS">Exam pass (one payment, until the exam)</option>
          </Select>
        </label>
        <label>
          <Label hint="from Play Console">Play product id</Label>
          <Input name="playProductId" required />
        </label>
        <label>
          <Label hint="subscriptions only">Play base plan id</Label>
          <Input name="playBasePlanId" />
        </label>
        <label className="sm:col-span-2">
          <Label hint="one per line: English | অসমীয়া">Features</Label>
          <textarea
            name="features"
            className="min-h-24 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
        </label>
      </form>
    </Modal>
  );
}

function Offers({ plan, onChange }: { plan: Plan; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/plans/${plan.id}/offers`, { method: "POST", body }),
    onSuccess: () => {
      setAdding(false);
      onChange();
    },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/offers/${id}`, { method: "PATCH", body }),
    onSuccess: onChange,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const num = (key: string) => (text(form, key) ? Number(text(form, key)) : null);
    const date = (key: string) =>
      text(form, key) ? new Date(text(form, key)).toISOString() : null;
    create.mutate({
      playOfferId: text(form, "playOfferId"),
      kind: text(form, "kind"),
      labelEn: text(form, "labelEn"),
      labelAs: orNull(text(form, "labelAs")),
      discountPct: num("discountPct"),
      freeDays: num("freeDays"),
      pricePaise: num("price") === null ? null : Math.round(num("price")! * 100),
      isAutoApplied: form.get("isAutoApplied") === "on",
      validFrom: date("validFrom"),
      validUntil: date("validUntil"),
    });
  }

  return (
    <Section
      title="Play offers"
      description={
        plan.billing === "EXAM_PASS"
          ? "Discount offers on this one-time product, created in Play Console (Monetize → Products → One-time products → purchase option → Add offer) with the same offer id and price. Combined offers are the prices used when the discount rules let discounts add up."
          : "Discounts and trials set up in Play Console for this subscription."
      }
      actions={
        <Button variant="ghost" onClick={() => setAdding((v) => !v)}>
          {adding ? "Cancel" : "Add offer"}
        </Button>
      }
    >
      <ErrorNote error={create.error ?? patch.error} />
      {plan.offers.map((offer) => (
        <div key={offer.id} className="flex flex-wrap items-center gap-2 py-1 text-sm">
          <span className="min-w-0 flex-1">
            <span className="font-medium">{offer.labelEn}</span>{" "}
            <span className="text-text-muted">
              ({offer.playOfferId} · {offer.kind.toLowerCase().replace("_", " ")}
              {offer.pricePaise !== null ? ` · ₹${offer.pricePaise / 100}` : ""}
              {offer.discountPct ? ` · −${offer.discountPct}%` : ""}
              {offer.freeDays ? ` · ${offer.freeDays} days free` : ""}
              {offer.validUntil
                ? ` · until ${new Date(offer.validUntil).toLocaleDateString("en-IN")}`
                : ""}
              )
            </span>
          </span>
          {offer.isAutoApplied ? (
            <Badge tone="good">shown to everyone</Badge>
          ) : (
            <Badge>code only</Badge>
          )}
          <Toggle
            checked={offer.isActive}
            label={`${offer.labelEn} active`}
            disabled={patch.isPending}
            onChange={(isActive) => patch.mutate({ id: offer.id, body: { isActive } })}
          />
        </div>
      ))}
      {adding ? (
        <form onSubmit={submit} className="mt-2 grid gap-2 sm:grid-cols-3">
          <Input name="playOfferId" placeholder="Play offer id" required />
          <Select name="kind" defaultValue="SEASONAL">
            {["INTRO", "FREE_TRIAL", "DISCOUNT", "SEASONAL", "CREATOR", "WIN_BACK", "COMBINED"].map(
              (k) => (
                <option key={k} value={k}>
                  {k.toLowerCase().replace("_", " ")}
                </option>
              ),
            )}
          </Select>
          <Input name="labelEn" placeholder="Label, e.g. Bihu offer" required />
          <Input name="labelAs" placeholder="অসমীয়া লেবেল" lang="as" className="font-assamese" />
          <Input
            name="price"
            type="number"
            min="0"
            step="0.01"
            placeholder="Price with offer, ₹"
            required={plan.billing === "EXAM_PASS"}
          />
          <Input name="discountPct" type="number" min="1" max="100" placeholder="% off" />
          <Input name="freeDays" type="number" min="1" max="365" placeholder="free days" />
          <label className="text-sm">
            <Label>From</Label>
            <Input name="validFrom" type="datetime-local" />
          </label>
          <label className="text-sm">
            <Label>Until</Label>
            <Input name="validUntil" type="datetime-local" />
          </label>
          <label className="flex items-center gap-2 self-end text-sm">
            <input type="checkbox" name="isAutoApplied" /> Show to everyone (no code)
          </label>
          <div className="sm:col-span-3">
            <Button type="submit" variant="primary" disabled={create.isPending}>
              Add offer
            </Button>
          </div>
        </form>
      ) : null}
      {plan.offers.length === 0 && !adding ? (
        <p className="text-sm text-text-muted">No offers yet.</p>
      ) : null}
    </Section>
  );
}

/** The remote-config limits each tier gets (changes apply within a minute, no release). */
function TierLimits() {
  const queryClient = useQueryClient();
  const tiers = useQuery({
    queryKey: ["tiers"],
    queryFn: () => api<{ value: Record<Tier, Limits>; isDefault: boolean }>("/tiers"),
  });
  const [draft, setDraft] = useState<Record<Tier, Limits> | null>(null);
  const value = draft ?? tiers.data?.value;
  const save = useMutation({
    mutationFn: (body: Record<Tier, Limits>) => api("/tiers", { method: "PUT", body }),
    onSuccess: () => {
      setDraft(null);
      return queryClient.invalidateQueries({ queryKey: ["tiers"] });
    },
  });
  if (!value) return null;
  const set = (tier: Tier, patch: Partial<Limits>) =>
    setDraft({ ...value, [tier]: { ...value[tier], ...patch } });

  return (
    <section>
      <p className="mb-3 text-sm text-text-muted">
        Applies within a minute, without an app release.
        {tiers.data?.isDefault ? " These are the built-in defaults until you save." : ""}
      </p>
      <ErrorNote error={tiers.error ?? save.error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-text-muted">
              <th className="p-3 font-semibold" />
              {SHOWN_TIERS.map(([tier, label]) => (
                <th key={tier} className="p-3 font-semibold">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {NUMBER_ROWS.map(([key, label, hint]) => (
              <tr key={key} className="border-b border-border">
                <td className="p-3">
                  {label}
                  {hint ? <span className="block text-xs text-text-muted">{hint}</span> : null}
                </td>
                {SHOWN_TIERS.map(([tier]) => (
                  <td key={tier} className="p-3">
                    <Input
                      type="number"
                      min={key === "switchAfterDays" ? "0" : "1"}
                      className="w-24"
                      aria-label={`${tier} ${label}`}
                      value={value[tier][key] ?? ""}
                      onChange={(e) =>
                        set(tier, {
                          [key]: e.target.value
                            ? Number(e.target.value)
                            : key === "switchAfterDays"
                              ? 0
                              : null,
                        })
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
            {BOOLEAN_ROWS.map(([key, label]) => (
              <tr key={key} className="border-b border-border last:border-0">
                <td className="p-3">{label}</td>
                {SHOWN_TIERS.map(([tier]) => (
                  <td key={tier} className="p-3">
                    <input
                      type="checkbox"
                      aria-label={`${tier} ${label}`}
                      checked={value[tier][key]}
                      onChange={(e) => set(tier, { [key]: e.target.checked })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="mt-3">
        <Button
          variant="primary"
          disabled={!draft || save.isPending}
          onClick={() => draft && save.mutate(draft)}
        >
          Save limits
        </Button>
      </div>
    </section>
  );
}

interface SignupConfig {
  enabled: boolean;
  softAfterActiveDays: number;
  snoozeDays: number;
  requireAfterActiveDays: number | null;
}

const MOMENTS: Record<string, string> = {
  HOME_CARD: "Card on Home",
  STREAK: "Streak",
  TEST_RESULT: "Test result",
  REQUIRED: "Sign-up required screen",
};

/** When guests are asked to sign up (remote config), and how the asks did lately. */
function SignupAsks() {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: ["signup-config"],
    queryFn: () =>
      api<{
        value: SignupConfig;
        isDefault: boolean;
        asks: Array<{ moment: string; action: string; count: number }>;
      }>("/signup-config"),
  });
  const [draft, setDraft] = useState<SignupConfig | null>(null);
  const value = draft ?? config.data?.value;
  const save = useMutation({
    mutationFn: (body: SignupConfig) => api("/signup-config", { method: "PUT", body }),
    onSuccess: () => {
      setDraft(null);
      return queryClient.invalidateQueries({ queryKey: ["signup-config"] });
    },
  });
  if (!value) return <ErrorNote error={config.error} />;
  const set = (patch: Partial<SignupConfig>) => setDraft({ ...value, ...patch });
  const count = (moment: string, action: string) =>
    config.data?.asks.find((a) => a.moment === moment && a.action === action)?.count ?? 0;

  return (
    <section className="space-y-4">
      <p className="text-sm text-text-muted">
        Guests can use the app without an account. Days count only when the student practised,
        across reinstalls on the same phone. Applies within a minute, without an app release.
        {config.data?.isDefault ? " These are the built-in defaults until you save." : ""}
      </p>
      <ErrorNote error={config.error ?? save.error} />
      <Card className="space-y-4 p-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          Ask guests to sign up
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="text-sm">
            No asks for the first
            <Input
              type="number"
              min="0"
              max="60"
              className="mt-1 w-24"
              value={value.softAfterActiveDays}
              onChange={(e) => set({ softAfterActiveDays: Number(e.target.value) || 0 })}
            />
            <span className="block text-xs text-text-muted">days of practice</span>
          </label>
          <label className="text-sm">
            After &ldquo;Not now&rdquo;, wait
            <Input
              type="number"
              min="1"
              max="30"
              className="mt-1 w-24"
              value={value.snoozeDays}
              onChange={(e) => set({ snoozeDays: Math.max(1, Number(e.target.value) || 1) })}
            />
            <span className="block text-xs text-text-muted">days before asking again</span>
          </label>
          <label className="text-sm">
            Require sign-up after
            <Input
              type="number"
              min="1"
              max="365"
              className="mt-1 w-24"
              placeholder="Never"
              value={value.requireAfterActiveDays ?? ""}
              onChange={(e) =>
                set({ requireAfterActiveDays: e.target.value ? Number(e.target.value) : null })
              }
            />
            <span className="block text-xs text-text-muted">days of practice (empty = never)</span>
          </label>
        </div>
      </Card>
      <div>
        <Button
          variant="primary"
          disabled={!draft || save.isPending}
          onClick={() => draft && save.mutate(draft)}
        >
          Save
        </Button>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-text-muted">
              <th className="p-3 font-semibold">Last 30 days</th>
              <th className="p-3 font-semibold">Shown</th>
              <th className="p-3 font-semibold">Not now</th>
              <th className="p-3 font-semibold">Tapped sign up</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(MOMENTS).map(([moment, label]) => (
              <tr key={moment} className="border-b border-border last:border-0">
                <td className="p-3">{label}</td>
                <td className="p-3 tabular-nums">{count(moment, "SHOWN")}</td>
                <td className="p-3 tabular-nums">{count(moment, "DISMISSED")}</td>
                <td className="p-3 tabular-nums">{count(moment, "ACCEPTED")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </section>
  );
}

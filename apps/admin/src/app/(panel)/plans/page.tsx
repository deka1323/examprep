"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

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
} from "@/components/ui";
import { api } from "@/lib/api";

type Tier = "FREE" | "BASIC" | "PRO";
interface Limits {
  dailyQuestions: number | null;
  paidTests: boolean;
  ads: boolean;
}
interface Offer {
  id: string;
  playOfferId: string;
  kind: string;
  labelEn: string;
  labelAs: string | null;
  discountPct: number | null;
  freeDays: number | null;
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

export default function PlansPage() {
  const queryClient = useQueryClient();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["plans"] });
  const [adding, setAdding] = useState(false);

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/plans", { method: "POST", body }),
    onSuccess: () => {
      setAdding(false);
      return refresh();
    },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/plans/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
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
    <>
      <PageHeader
        title="Plans"
        description="What students can buy through Google Play. Create each product (and its base plans and offers) in Play Console first, then add it here with the same ids. Prices shown in the app come from Play; the price here is only a fallback."
        actions={
          <Button variant="primary" onClick={() => setAdding((v) => !v)}>
            {adding ? "Cancel" : "New plan"}
          </Button>
        }
      />
      <ErrorNote error={plans.error ?? create.error ?? patch.error} />

      {adding ? (
        <Card className="mb-6 p-4">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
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
            <div className="sm:col-span-2">
              <Button type="submit" variant="primary" disabled={create.isPending}>
                Create (inactive until you switch it on)
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {plans.data?.length === 0 ? (
        <EmptyState title="No plans yet">Students see the free tier only.</EmptyState>
      ) : null}
      <div className="space-y-3">
        {plans.data?.map((plan) => (
          <Card key={plan.id} className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {plan.nameEn}{" "}
                  {plan.nameAs ? (
                    <span className="font-assamese font-normal text-text-muted">
                      · {plan.nameAs}
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-text-muted">
                  {plan.code} · {plan.playProductId}
                  {plan.playBasePlanId ? ` / ${plan.playBasePlanId}` : ""} ·{" "}
                  {plan.scope === "ALL_EXAMS" ? "all exams" : "main exam"} ·{" "}
                  {plan.billing === "SUBSCRIPTION" ? "subscription" : "exam pass"} ·{" "}
                  {rupees(plan.displayPricePaise)} · {plan._count.purchases} purchases
                </p>
              </div>
              <Badge tone={plan.tier === "PRO" ? "accent" : "neutral"}>{plan.tier}</Badge>
              <Button
                variant={plan.isActive ? "secondary" : "primary"}
                onClick={() => patch.mutate({ id: plan.id, body: { isActive: !plan.isActive } })}
              >
                {plan.isActive ? "On sale · stop" : "Off sale · start selling"}
              </Button>
            </div>
            {plan.features.length ? (
              <ul className="mt-2 list-disc pl-6 text-sm text-text-muted">
                {plan.features.map((f) => (
                  <li key={f.en}>
                    {f.en}
                    {f.as ? <span className="font-assamese"> · {f.as}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {plan.billing === "SUBSCRIPTION" ? <Offers plan={plan} onChange={refresh} /> : null}
          </Card>
        ))}
      </div>

      <TierLimits />
    </>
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
      isAutoApplied: form.get("isAutoApplied") === "on",
      validFrom: date("validFrom"),
      validUntil: date("validUntil"),
    });
  }

  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-semibold tracking-wide text-text-muted uppercase">Play offers</p>
        <Button variant="ghost" onClick={() => setAdding((v) => !v)}>
          {adding ? "Cancel" : "Add offer"}
        </Button>
      </div>
      <ErrorNote error={create.error ?? patch.error} />
      {plan.offers.map((offer) => (
        <div key={offer.id} className="flex flex-wrap items-center gap-2 py-1 text-sm">
          <span className="min-w-0 flex-1">
            <span className="font-medium">{offer.labelEn}</span>{" "}
            <span className="text-text-muted">
              ({offer.playOfferId} · {offer.kind.toLowerCase().replace("_", " ")}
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
          <Button
            variant="ghost"
            onClick={() => patch.mutate({ id: offer.id, body: { isActive: !offer.isActive } })}
          >
            {offer.isActive ? "Active · turn off" : "Off · turn on"}
          </Button>
        </div>
      ))}
      {adding ? (
        <form onSubmit={submit} className="mt-2 grid gap-2 sm:grid-cols-3">
          <Input name="playOfferId" placeholder="Play offer id" required />
          <Select name="kind" defaultValue="SEASONAL">
            {["INTRO", "FREE_TRIAL", "DISCOUNT", "SEASONAL", "CREATOR", "WIN_BACK"].map((k) => (
              <option key={k} value={k}>
                {k.toLowerCase().replace("_", " ")}
              </option>
            ))}
          </Select>
          <Input name="labelEn" placeholder="Label, e.g. Bihu offer" required />
          <Input name="labelAs" placeholder="অসমীয়া লেবেল" lang="as" className="font-assamese" />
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
    </div>
  );
}

const TIERS: Tier[] = ["FREE", "BASIC", "PRO"];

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
    <section className="mt-10">
      <h2 className="mb-1 text-lg font-bold">What each tier gets</h2>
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
              {TIERS.map((tier) => (
                <th key={tier} className="p-3 font-semibold">
                  {tier}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border">
              <td className="p-3">Practice questions a day (empty = unlimited)</td>
              {TIERS.map((tier) => (
                <td key={tier} className="p-3">
                  <Input
                    type="number"
                    min="1"
                    className="w-24"
                    aria-label={`${tier} questions a day`}
                    value={value[tier].dailyQuestions ?? ""}
                    onChange={(e) =>
                      set(tier, { dailyQuestions: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                </td>
              ))}
            </tr>
            {(
              [
                ["paidTests", "Paid mock tests"],
                ["ads", "Shows ads"],
              ] as const
            ).map(([key, label]) => (
              <tr key={key} className="border-b border-border last:border-0">
                <td className="p-3">{label}</td>
                {TIERS.map((tier) => (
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

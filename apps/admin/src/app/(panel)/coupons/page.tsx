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

/** Codes students type in the app: a Play offer at checkout, or free days of a tier. */
export default function CouponsPage() {
  const queryClient = useQueryClient();
  const coupons = useQuery({ queryKey: ["coupons"], queryFn: () => api<Coupon[]>("/coupons") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<PlanOffers[]>("/plans") });
  const creators = useQuery({
    queryKey: ["creators"],
    queryFn: () => api<{ creators: Array<{ id: string; name: string }> }>("/creators"),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["coupons"] });
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"PLAY_OFFER" | "FREE_DAYS">("FREE_DAYS");

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/coupons", { method: "POST", body }),
    onSuccess: () => {
      setAdding(false);
      return refresh();
    },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/coupons/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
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
    <>
      <PageHeader
        title="Coupons"
        description="Codes students enter on the Plans screen. A Play-offer code unlocks that offer at checkout (the discount itself is set in Play Console); a free-days code grants a tier at once. Codes linked to a creator credit the creator."
        actions={
          <Button variant="primary" onClick={() => setAdding((v) => !v)}>
            {adding ? "Cancel" : "New coupon"}
          </Button>
        }
      />
      <ErrorNote error={coupons.error ?? create.error ?? patch.error} />

      {adding ? (
        <Card className="mb-6 p-4">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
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
                  <Input
                    name="grantDays"
                    type="number"
                    min="1"
                    max="365"
                    required
                    defaultValue="7"
                  />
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
            <div className="sm:col-span-3">
              <Button type="submit" variant="primary" disabled={create.isPending}>
                Create coupon
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {coupons.data?.length === 0 ? <EmptyState title="No coupons yet" /> : null}
      <Card className="divide-y divide-border">
        {coupons.data?.map((coupon) => {
          const rules = describeRules(coupon.eligibility);
          return (
            <div key={coupon.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className="font-mono font-semibold">{coupon.code}</span>
              <span className="min-w-0 flex-1">
                {coupon.kind === "FREE_DAYS"
                  ? `${coupon.grantDays} days of ${coupon.grantTier}`
                  : `${coupon.offer?.plan.code} · ${coupon.offer?.labelEn}`}
                <span className="text-text-muted">
                  {" "}
                  · used {coupon.redemptionCount}
                  {coupon.maxRedemptions ? ` / ${coupon.maxRedemptions}` : ""}
                  {coupon.creator ? ` · ${coupon.creator.name}` : ""}
                  {day(coupon.validUntil) ? ` · until ${day(coupon.validUntil)}` : ""}
                  {rules.length ? ` · ${rules.join(", ")}` : ""}
                </span>
              </span>
              <Badge tone={coupon.isActive ? "good" : "neutral"}>
                {coupon.isActive ? "active" : "off"}
              </Badge>
              <Button
                variant="ghost"
                onClick={() =>
                  patch.mutate({ id: coupon.id, body: { isActive: !coupon.isActive } })
                }
              >
                {coupon.isActive ? "Turn off" : "Turn on"}
              </Button>
            </div>
          );
        })}
      </Card>
    </>
  );
}

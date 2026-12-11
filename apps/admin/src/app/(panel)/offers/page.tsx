"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Section, StatStrip } from "@/components/display";
import { Badge, Button, Card, ErrorNote, Input, Label, PageHeader, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { rupees } from "@/lib/creators";

interface Offer {
  id: string;
  playOfferId: string;
  kind: string;
  labelEn: string;
  pricePaise: number | null;
  discountPct: number | null;
  isAutoApplied: boolean;
  isActive: boolean;
  validFrom: string | null;
  validUntil: string | null;
  plan: { id: string; code: string; nameEn: string; billing: string; displayPricePaise: number };
  coupons: Array<{ id: string; code: string; isActive: boolean }>;
  creators: Array<{ id: string; name: string; code: string }>;
  _count: { purchases: number };
}
interface Discounts {
  stackCreatorWithOffer: boolean;
  stackCodeWithSale: boolean;
  maxDiscountPct: number;
  offerCodesPerAccount: number;
  creatorDiscountFirstPurchaseOnly: boolean;
  creatorCodeSwitchable: boolean;
}
interface Policy {
  discounts: Discounts;
  creators: Record<string, unknown>;
}

const col = columnHelper<Offer>();
const use = (o: Offer) =>
  o.isAutoApplied
    ? "Sale (everyone)"
    : o.kind === "COMBINED"
      ? "Combined price"
      : o.creators.length
        ? "Creator price"
        : o.coupons.length
          ? "Offer code"
          : "Unused";

/**
 * Every Play offer in one place: switch a sale on or off, see which codes and creators unlock
 * each price, and set how discounts combine.
 */
export default function OffersPage() {
  const queryClient = useQueryClient();
  const offers = useQuery({ queryKey: ["offers"], queryFn: () => api<Offer[]>("/offers") });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/offers/${id}`, { method: "PATCH", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["offers"] }),
  });
  const rows = useMemo(() => offers.data ?? [], [offers.data]);
  const now = offers.dataUpdatedAt;
  const live = (o: Offer) =>
    o.isActive &&
    (!o.validFrom || Date.parse(o.validFrom) <= now) &&
    (!o.validUntil || Date.parse(o.validUntil) > now);

  const columns = useMemo<DataTableColumn<Offer>[]>(
    () => [
      col.accessor("labelEn", {
        header: "Offer",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.labelEn}</p>
            <p className="font-mono text-xs text-text-muted">
              {row.original.plan.code} · {row.original.playOfferId}
            </p>
          </div>
        ),
      }),
      col.accessor(use, { id: "use", header: "Used as", meta: { filter: "select" } }),
      col.accessor((o) => o.pricePaise ?? -1, {
        id: "price",
        header: "Price",
        meta: { align: "end" },
        cell: ({ row }) =>
          row.original.pricePaise !== null ? (
            <span>
              <strong>{rupees(row.original.pricePaise)}</strong>{" "}
              <span className="text-xs text-text-muted line-through">
                {rupees(row.original.plan.displayPricePaise)}
              </span>
            </span>
          ) : row.original.discountPct ? (
            `−${row.original.discountPct}%`
          ) : (
            "—"
          ),
      }),
      col.accessor(
        (o) => [...o.coupons.map((c) => c.code), ...o.creators.map((c) => c.code)].join(", "),
        {
          id: "unlocks",
          header: "Unlocked by",
          cell: ({ row }) => (
            <div className="flex flex-wrap gap-1">
              {row.original.isAutoApplied ? <Badge tone="good">everyone</Badge> : null}
              {row.original.coupons.map((c) => (
                <Badge key={c.id} tone={c.isActive ? "neutral" : "neutral"}>
                  {c.code}
                </Badge>
              ))}
              {row.original.creators.map((c) => (
                <Link key={c.id} href={`/creators/${c.id}`} onClick={(e) => e.stopPropagation()}>
                  <Badge tone="accent">{c.name}</Badge>
                </Link>
              ))}
            </div>
          ),
        },
      ),
      col.accessor((o) => o._count.purchases, {
        id: "bought",
        header: "Bought",
        meta: { align: "end" },
      }),
      col.accessor(
        (o) => (o.validUntil ? new Date(o.validUntil).toLocaleDateString("en-IN") : "no end"),
        {
          id: "until",
          header: "Until",
        },
      ),
      col.accessor((o) => (o.isActive ? "On" : "Off"), {
        id: "active",
        header: "On",
        meta: { filter: "select", align: "center" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isActive}
            label={`${row.original.labelEn} on`}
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
        title="Offers & rules"
        description="Discount prices set up in Play Console. Switch a sale on to show it to everyone; switch any offer off to stop it at once. Add offers on the Plans page, codes on Offer codes, creator prices on Creators."
      />
      <StatStrip
        items={[
          {
            label: "Live sales",
            value: rows.filter((o) => o.isAutoApplied && live(o)).length,
            tone: "good",
            hint: "shown to everyone",
          },
          { label: "Live offers", value: rows.filter(live).length, hint: `of ${rows.length}` },
          { label: "Creator prices", value: rows.filter((o) => o.creators.length).length },
          {
            label: "Bought with an offer",
            value: rows.reduce((n, o) => n + o._count.purchases, 0),
          },
        ]}
      />
      <ErrorNote error={patch.error} />
      <DataTable
        tableId="offers"
        columns={columns}
        data={rows}
        getRowId={(o) => o.id}
        rowClassName={(o) => (live(o) ? undefined : "opacity-60")}
        searchPlaceholder="Search offers"
        isLoading={offers.isLoading}
        error={offers.error}
        onRetry={() => void offers.refetch()}
        empty={{ title: "No offers yet", description: "Add one to a plan on the Plans page." }}
      />
      <DiscountRules />
    </>
  );
}

function DiscountRules() {
  const queryClient = useQueryClient();
  const policy = useQuery({
    queryKey: ["referral-policy"],
    queryFn: () => api<Policy>("/referral-policy"),
  });
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (body: Policy) => api("/referral-policy", { method: "PUT", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["referral-policy"] });
      setSaved(true);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!policy.data) return;
    const form = new FormData(event.currentTarget);
    const on = (key: string) => form.get(key) === "on";
    setSaved(false);
    save.mutate({
      ...policy.data,
      discounts: {
        stackCreatorWithOffer: on("stackCreatorWithOffer"),
        stackCodeWithSale: on("stackCodeWithSale"),
        maxDiscountPct: Number(form.get("maxDiscountPct")),
        offerCodesPerAccount: Number(form.get("offerCodesPerAccount")),
        creatorDiscountFirstPurchaseOnly: on("creatorDiscountFirstPurchaseOnly"),
        creatorCodeSwitchable: on("creatorCodeSwitchable"),
      },
    });
  }
  const d = policy.data?.discounts;
  return (
    <Card className="mt-6 p-5">
      <Section
        title="How discounts combine"
        description="When a student could get more than one price, they get the lowest single one unless adding up is allowed below. Added-up prices need a Combined offer in Play at exactly that price; without one the student gets the best single price. The creator is credited either way."
      >
        <ErrorNote error={policy.error ?? save.error} />
        {d ? (
          <form key={JSON.stringify(d)} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="stackCreatorWithOffer"
                defaultChecked={d.stackCreatorWithOffer}
                className="mt-1"
              />
              <span>
                <strong>Creator code + a sale or offer code add up</strong>
                <br />
                <span className="text-text-muted">Off: whichever is cheaper.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="stackCodeWithSale"
                defaultChecked={d.stackCodeWithSale}
                className="mt-1"
              />
              <span>
                <strong>Offer code + a running sale add up</strong>
                <br />
                <span className="text-text-muted">Off: whichever is cheaper.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="creatorDiscountFirstPurchaseOnly"
                defaultChecked={d.creatorDiscountFirstPurchaseOnly}
                className="mt-1"
              />
              <span>
                <strong>Creator price on the first purchase only</strong>
                <br />
                <span className="text-text-muted">
                  Later purchases pay the regular or sale price.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="creatorCodeSwitchable"
                defaultChecked={d.creatorCodeSwitchable}
                className="mt-1"
              />
              <span>
                <strong>Students may switch creator</strong>
                <br />
                <span className="text-text-muted">
                  By typing another creator’s code before paying. Off: the first link or code is
                  final.
                </span>
              </span>
            </label>
            <label>
              <Label hint="% of the regular price">Total discount never above</Label>
              <Input
                name="maxDiscountPct"
                type="number"
                min="0"
                max="100"
                defaultValue={d.maxDiscountPct}
              />
            </label>
            <label>
              <Label hint="different codes, ever">Offer codes per account</Label>
              <Input
                name="offerCodesPerAccount"
                type="number"
                min="1"
                max="20"
                defaultValue={d.offerCodesPerAccount}
              />
            </label>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Button type="submit" variant="primary" disabled={save.isPending}>
                Save rules
              </Button>
              {saved ? (
                <span className="text-sm text-correct">
                  Saved: the app uses them within a minute.
                </span>
              ) : null}
            </div>
          </form>
        ) : null}
      </Section>
    </Card>
  );
}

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
} from "@/components/ui";
import { api } from "@/lib/api";

interface Creator {
  id: string;
  name: string;
  channelUrl: string | null;
  contact: string | null;
  revShareBps: number;
  isActive: boolean;
  coupons: Array<{ id: string; code: string; isActive: boolean }>;
  stats: {
    students: number;
    newStudents: number;
    redemptions: number;
    purchases: number;
    revenuePaise: number;
    sharePaise: number;
  };
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const thisMonth = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);

/**
 * YouTubers and community promoters. Students are credited to the first creator whose code or
 * link they used; the monthly numbers are what a payout is worked out from.
 */
export default function CreatorsPage() {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(thisMonth);
  const [adding, setAdding] = useState(false);
  const creators = useQuery({
    queryKey: ["creators", month],
    queryFn: () => api<{ month: string; creators: Creator[] }>(`/creators?month=${month}`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["creators"] });
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/creators", { method: "POST", body }),
    onSuccess: () => {
      setAdding(false);
      return refresh();
    },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/creators/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    create.mutate({
      name: value("name"),
      channelUrl: value("channelUrl") || null,
      contact: value("contact") || null,
      revShareBps: Math.round(Number(value("share") || 0) * 100),
    });
  }

  const list = creators.data?.creators ?? [];
  const totals = list.reduce(
    (sum, c) => ({
      revenue: sum.revenue + c.stats.revenuePaise,
      share: sum.share + c.stats.sharePaise,
    }),
    { revenue: 0, share: 0 },
  );

  return (
    <>
      <PageHeader
        title="Creators"
        description="Revenue counts plans bought in the month by students each creator brought, at the price paid (refunds excluded). Renewals in later months are not counted yet."
        actions={
          <>
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="w-40"
              aria-label="Month"
            />
            <Button variant="primary" onClick={() => setAdding((v) => !v)}>
              {adding ? "Cancel" : "New creator"}
            </Button>
          </>
        }
      />
      <ErrorNote error={creators.error ?? create.error ?? patch.error} />

      {adding ? (
        <Card className="mb-6 p-4">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
            <label>
              <Label>Name</Label>
              <Input name="name" required />
            </label>
            <label>
              <Label>Channel link</Label>
              <Input name="channelUrl" type="url" />
            </label>
            <label>
              <Label>Contact</Label>
              <Input name="contact" />
            </label>
            <label>
              <Label hint="% of revenue">Share</Label>
              <Input name="share" type="number" min="0" max="50" step="0.5" defaultValue="10" />
            </label>
            <div className="sm:col-span-4">
              <Button type="submit" variant="primary" disabled={create.isPending}>
                Add creator
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {list.length === 0 && creators.isSuccess ? <EmptyState title="No creators yet" /> : null}
      {list.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-text-muted">
                <th className="p-3 font-semibold">Creator</th>
                <th className="p-3 font-semibold">Codes</th>
                <th className="p-3 text-right font-semibold">Students (new)</th>
                <th className="p-3 text-right font-semibold">Codes used</th>
                <th className="p-3 text-right font-semibold">Plans bought</th>
                <th className="p-3 text-right font-semibold">Revenue</th>
                <th className="p-3 text-right font-semibold">Share</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="border-b border-border last:border-0">
                  <td className="p-3">
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-xs text-text-muted">
                      {c.revShareBps / 100}%{c.contact ? ` · ${c.contact}` : ""}
                      {c.channelUrl ? (
                        <>
                          {" · "}
                          <a
                            href={c.channelUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                          >
                            channel
                          </a>
                        </>
                      ) : null}
                    </p>
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      {c.coupons.map((k) => (
                        <Badge key={k.id} tone={k.isActive ? "accent" : "neutral"}>
                          {k.code}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="p-3 text-right">
                    {c.stats.students} ({c.stats.newStudents})
                  </td>
                  <td className="p-3 text-right">{c.stats.redemptions}</td>
                  <td className="p-3 text-right">{c.stats.purchases}</td>
                  <td className="p-3 text-right">{rupees(c.stats.revenuePaise)}</td>
                  <td className="p-3 text-right font-semibold">{rupees(c.stats.sharePaise)}</td>
                  <td className="p-3 text-right">
                    <Button
                      variant="ghost"
                      onClick={() => patch.mutate({ id: c.id, body: { isActive: !c.isActive } })}
                    >
                      {c.isActive ? "Active · pause" : "Paused · resume"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="p-3" colSpan={5}>
                  {creators.data?.month}
                </td>
                <td className="p-3 text-right">{rupees(totals.revenue)}</td>
                <td className="p-3 text-right">{rupees(totals.share)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </Card>
      ) : null}
    </>
  );
}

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

interface Found {
  id: string;
  phoneNumber: string | null;
  createdAt: string;
  profile: { displayName: string } | null;
}
interface Billing {
  user: { id: string; phoneNumber: string | null; profile: { displayName: string } | null };
  purchases: Array<{
    id: string;
    state: string;
    orderId: string | null;
    autoRenewing: boolean;
    acknowledged: boolean;
    pricePaise: number | null;
    startsAt: string | null;
    expiresAt: string | null;
    createdAt: string;
    plan: { code: string; nameEn: string };
    examPaper: { nameEn: string } | null;
  }>;
  entitlements: Array<{
    id: string;
    tier: string;
    source: string;
    startsAt: string;
    endsAt: string;
    revokedAt: string | null;
    note: string | null;
    examPaper: { nameEn: string } | null;
  }>;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN") : "–");

/** Support: a student's purchases and access, with staff grants (always with a reason). */
export default function StudentsPage() {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const found = useQuery({
    queryKey: ["students", query],
    queryFn: () => api<Found[]>(`/students?q=${encodeURIComponent(query)}`),
    enabled: query.trim().length >= 4,
  });

  return (
    <>
      <PageHeader
        title="Students"
        description="Find a student by phone number to see their Play purchases and what they can use. Paid access ends through a refund in Play Console; grants made here can be revoked here."
      />
      <Input
        type="search"
        placeholder="Phone number (at least 4 digits) or user id"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="mb-4 max-w-md"
        aria-label="Find a student"
      />
      <ErrorNote error={found.error} />
      {found.data && found.data.length === 0 ? <EmptyState title="No student found" /> : null}
      <div className="mb-6 flex flex-wrap gap-2">
        {found.data?.map((s) => (
          <Button
            key={s.id}
            variant={selected === s.id ? "primary" : "secondary"}
            onClick={() => setSelected(s.id)}
          >
            {s.profile?.displayName ?? "Aspirant"} · {s.phoneNumber ?? "guest"}
          </Button>
        ))}
      </div>
      {selected ? <StudentBilling id={selected} /> : null}
    </>
  );
}

function StudentBilling({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const billing = useQuery({
    queryKey: ["student-billing", id],
    queryFn: () => api<Billing>(`/students/${id}/billing`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["student-billing", id] });
  const grant = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/students/${id}/entitlements`, { method: "POST", body }),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (entitlementId: string) =>
      api(`/entitlements/${entitlementId}/revoke`, { method: "POST", body: {} }),
    onSuccess: refresh,
  });
  const data = billing.data;
  // "Live" as of when the data was fetched.
  const now = billing.dataUpdatedAt;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    grant.mutate({
      tier: String(form.get("tier")),
      days: Number(form.get("days")),
      note: String(form.get("note") ?? "").trim(),
    });
    event.currentTarget.reset();
  }

  return (
    <div className="space-y-6">
      <ErrorNote error={billing.error ?? grant.error ?? revoke.error} />
      <section>
        <h2 className="mb-2 text-lg font-bold">Access</h2>
        <Card className="divide-y divide-border">
          {data?.entitlements.length === 0 ? (
            <p className="p-4 text-sm text-text-muted">Free tier only.</p>
          ) : null}
          {data?.entitlements.map((e) => {
            const live =
              !e.revokedAt && Date.parse(e.endsAt) > now && Date.parse(e.startsAt) <= now;
            return (
              <div key={e.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <Badge tone={live ? "good" : "neutral"}>{e.tier}</Badge>
                <span className="min-w-0 flex-1">
                  {e.examPaper?.nameEn ?? "All exams"} · {day(e.startsAt)} → {day(e.endsAt)} ·{" "}
                  {e.source.toLowerCase().replace("_", " ")}
                  {e.note ? <span className="text-text-muted"> · {e.note}</span> : null}
                  {e.revokedAt ? <span className="text-wrong"> · revoked</span> : null}
                </span>
                {live && e.source !== "PURCHASE" ? (
                  <Button variant="danger" onClick={() => revoke.mutate(e.id)}>
                    Revoke
                  </Button>
                ) : null}
              </div>
            );
          })}
        </Card>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">Grant access</h2>
        <Card className="p-4">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
            <label>
              <Label>Tier</Label>
              <Select name="tier" defaultValue="PRO">
                <option value="BASIC">Basic</option>
                <option value="PRO">Pro</option>
              </Select>
            </label>
            <label>
              <Label>Days</Label>
              <Input name="days" type="number" min="1" max="400" defaultValue="30" required />
            </label>
            <label className="sm:col-span-2">
              <Label>Reason</Label>
              <Input
                name="note"
                required
                minLength={3}
                placeholder="e.g. payment failed twice, goodwill"
              />
            </label>
            <div className="sm:col-span-4">
              <Button type="submit" variant="primary" disabled={grant.isPending}>
                Grant (all exams)
              </Button>
            </div>
          </form>
        </Card>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">Play purchases</h2>
        {data?.purchases.length === 0 ? <EmptyState title="No purchases" /> : null}
        <Card className="divide-y divide-border">
          {data?.purchases.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <Badge
                tone={
                  ["ACTIVE", "IN_GRACE_PERIOD"].includes(p.state)
                    ? "good"
                    : ["REFUNDED", "REVOKED"].includes(p.state)
                      ? "bad"
                      : "neutral"
                }
              >
                {p.state.toLowerCase().replaceAll("_", " ")}
              </Badge>
              <span className="min-w-0 flex-1">
                {p.plan.nameEn}
                {p.examPaper ? ` · ${p.examPaper.nameEn}` : ""} · {day(p.startsAt)} →{" "}
                {day(p.expiresAt)}
                {p.pricePaise != null ? ` · ₹${p.pricePaise / 100}` : ""}
                <span className="text-text-muted">
                  {" "}
                  · {p.orderId ?? "no order id"}
                  {p.autoRenewing ? " · renews" : ""}
                  {p.acknowledged ? "" : " · not acknowledged yet"}
                </span>
              </span>
            </div>
          ))}
        </Card>
      </section>
    </div>
  );
}

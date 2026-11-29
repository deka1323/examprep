"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useDeferredValue, useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Section, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, Button, Card, ErrorNote, Input, Label, PageHeader, Select } from "@/components/ui";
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

const col = columnHelper<Found>();
const nameOf = (s: { profile: { displayName: string } | null }) =>
  s.profile?.displayName ?? "Aspirant";

/** Support: a student's purchases and access, with staff grants (always with a reason). */
export default function StudentsPage() {
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim());
  const [openId, setOpenId] = useState<string | null>(null);
  const found = useQuery({
    queryKey: ["students", search],
    queryFn: () => api<Found[]>(`/students?q=${encodeURIComponent(search)}`),
    enabled: search.length >= 4,
  });
  const rows = useMemo(() => found.data ?? [], [found.data]);
  const selected = rows.find((s) => s.id === openId) ?? null;
  const columns = useMemo<DataTableColumn<Found>[]>(
    () => [
      col.accessor(nameOf, {
        id: "name",
        header: "Student",
        meta: { alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-semibold">{getValue()}</span>,
      }),
      col.accessor((s) => s.phoneNumber ?? "guest", { id: "phone", header: "Phone" }),
      col.accessor("createdAt", {
        header: "Joined",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Students"
        description="Find a student by phone number to see their Play purchases and what they can use. Paid access ends through a refund in Play Console; grants made here can be revoked here."
      />
      <Card className="mb-5 p-4">
        <label className="relative block max-w-md">
          <Search
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-muted"
            aria-hidden
          />
          <Input
            type="search"
            placeholder="Phone number (at least 4 digits) or user id"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
            aria-label="Find a student"
            autoFocus
          />
        </label>
        <p className="mt-2 text-xs text-text-muted">
          Students are only listed when you search, so phone numbers aren&apos;t on screen by
          default.
        </p>
      </Card>
      {search.length >= 4 ? (
        <DataTable
          key={search}
          tableId="students"
          columns={columns}
          data={rows}
          getRowId={(s) => s.id}
          onRowClick={(s) => setOpenId(s.id)}
          rowLabel={(s) => nameOf(s)}
          searchPlaceholder="Filter results"
          isLoading={found.isLoading}
          error={found.error}
          onRetry={() => void found.refetch()}
          empty={{
            title: "No student found",
            description: "Check the number, or try the last few digits.",
          }}
        />
      ) : null}
      {selected ? (
        <Modal
          size="xl"
          title={nameOf(selected)}
          subtitle={`${selected.phoneNumber ?? "guest"} · joined ${new Date(selected.createdAt).toLocaleDateString("en-IN")}`}
          onClose={() => setOpenId(null)}
        >
          <StudentBilling id={selected.id} />
        </Modal>
      ) : null}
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
  const [tab, setTab] = useState<"access" | "purchases">("access");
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
    setTab("access");
  }

  const liveCount =
    data?.entitlements.filter(
      (e) => !e.revokedAt && Date.parse(e.endsAt) > now && Date.parse(e.startsAt) <= now,
    ).length ?? 0;

  return (
    <div>
      <ErrorNote error={billing.error ?? grant.error ?? revoke.error} />
      <Tabs
        label="Student"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "access", label: "Access", count: liveCount },
          { id: "purchases", label: "Play purchases", count: data?.purchases.length ?? 0 },
        ]}
      />
      {tab === "access" ? (
        <>
          <Section title="What they can use">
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
                      <Button
                        variant="danger"
                        onClick={() => {
                          if (window.confirm(`Revoke this ${e.tier} access now?`))
                            revoke.mutate(e.id);
                        }}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </Card>
          </Section>
          <Section
            title="Grant access"
            description="Always give a reason: it's kept in the audit log."
          >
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
          </Section>
        </>
      ) : (
        <Card className="divide-y divide-border">
          {data?.purchases.length === 0 ? (
            <p className="p-4 text-sm text-text-muted">No purchases.</p>
          ) : null}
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
      )}
    </div>
  );
}

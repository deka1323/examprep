"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import {
  DataTable,
  columnHelper,
  type DataTableColumn,
  type RemoteQuery,
} from "@/components/data-table";
import { Section, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, Button, Card, ErrorNote, Input, Label, PageHeader, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { METHOD_LABEL, type Method } from "@/lib/creators";

interface Found {
  id: string;
  /** Null for a guest, or an account with only a phone number. */
  email: string | null;
  isAnonymous: boolean;
  phoneNumber: string | null;
  createdAt: string;
  profile: { displayName: string } | null;
  /** The plan in force; null on Basic (free). */
  pro: { endsAt: string; source: string } | null;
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

type Kind = "registered" | "guest" | "all";
type PlanFilter = "all" | "pro" | "basic";

/** Every student, newest first; a row opens their purchases and access, with staff grants. */
export default function StudentsPage() {
  const [query, setQuery] = useState<RemoteQuery>({
    search: "",
    sorting: [{ id: "createdAt", desc: true }],
    pageIndex: 0,
    pageSize: 25,
  });
  const [kind, setKind] = useState<Kind>("registered");
  const [plan, setPlan] = useState<PlanFilter>("all");
  const [selected, setSelected] = useState<Found | null>(null);
  const [deleted, setDeleted] = useState(false);
  const queryClient = useQueryClient();

  // Ask the server once typing pauses, not on every letter.
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.search.trim()), 300);
    return () => clearTimeout(timer);
  }, [query.search]);

  const order = query.sorting[0];
  const params = new URLSearchParams({
    q: search,
    kind,
    plan,
    sort: order?.id === "name" ? "name" : "createdAt",
    dir: order && !order.desc ? "asc" : "desc",
    page: String(query.pageIndex + 1),
    pageSize: String(query.pageSize),
  }).toString();
  const students = useQuery({
    queryKey: ["students", params],
    queryFn: () => api<{ items: Found[]; total: number }>(`/students?${params}`),
    // The page on screen stays until the next one arrives.
    placeholderData: keepPreviousData,
  });
  const toFirstPage = () => setQuery((q) => ({ ...q, pageIndex: 0 }));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["students"] });

  const columns = useMemo<DataTableColumn<Found>[]>(
    () => [
      col.accessor(nameOf, {
        id: "name",
        header: "Student",
        meta: { alwaysVisible: true },
        cell: ({ getValue }) => (
          <span className="font-semibold whitespace-nowrap">{getValue()}</span>
        ),
      }),
      col.accessor((s) => s.email ?? (s.isAnonymous ? "guest" : "–"), {
        id: "email",
        header: "Email",
        enableSorting: false,
      }),
      col.accessor((s) => s.phoneNumber ?? "–", {
        id: "phone",
        header: "Phone",
        enableSorting: false,
      }),
      col.accessor((s) => (s.pro ? "Pro" : "Basic"), {
        id: "plan",
        header: "Plan",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.pro ? (
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <Badge tone="good">Pro</Badge>
              <span className="text-xs text-text-muted">until {day(row.original.pro.endsAt)}</span>
            </span>
          ) : (
            <Badge>Basic</Badge>
          ),
      }),
      col.accessor("createdAt", {
        header: "Joined",
        sortDescFirst: true,
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Students"
        description="Everyone who uses the app, newest first. Open a student to see their Play purchases and what they can use, or to give them Pro. Paid access ends through a refund in Play Console; access given here can be revoked here."
      />
      {deleted ? (
        <p role="status" className="mb-5 text-sm font-semibold text-correct">
          The account was deleted. Reply to the student to tell them it&apos;s done.
        </p>
      ) : null}
      <DataTable
        tableId="students"
        columns={columns}
        data={students.data?.items}
        getRowId={(s) => s.id}
        onRowClick={(s) => {
          setDeleted(false);
          setSelected(s);
        }}
        rowLabel={nameOf}
        searchPlaceholder="Name, phone, email or user id"
        pageSizes={[25, 50, 100]}
        isLoading={students.isPending}
        error={students.error}
        onRetry={() => void students.refetch()}
        empty={{
          title: "No students here",
          description: "Change the search or the filters. Guests have their own filter.",
        }}
        remote={{
          query,
          onChange: setQuery,
          total: students.data?.total ?? 0,
          filters: (
            <>
              <Select
                aria-label="Filter by account"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as Kind);
                  toFirstPage();
                }}
                className="h-9 w-auto"
              >
                <option value="registered">Signed up</option>
                <option value="guest">Guests</option>
                <option value="all">Signed up and guests</option>
              </Select>
              <Select
                aria-label="Filter by plan"
                value={plan}
                onChange={(e) => {
                  setPlan(e.target.value as PlanFilter);
                  toFirstPage();
                }}
                className="h-9 w-auto"
              >
                <option value="all">Any plan</option>
                <option value="pro">Pro</option>
                <option value="basic">Basic</option>
              </Select>
            </>
          ),
        }}
      />
      {selected ? (
        <Modal
          size="xl"
          title={nameOf(selected)}
          subtitle={`${[selected.email ?? (selected.isAnonymous ? "guest" : null), selected.phoneNumber].filter(Boolean).join(" · ")} · joined ${new Date(selected.createdAt).toLocaleDateString("en-IN")}`}
          onClose={() => setSelected(null)}
        >
          <StudentBilling id={selected.id} />
          <StudentSource id={selected.id} />
          <DeleteStudent
            student={selected}
            onDeleted={() => {
              setDeleted(true);
              setSelected(null);
              void refresh();
            }}
          />
        </Modal>
      ) : null}
    </>
  );
}

/** For students who ask by email; those with the app can do it themselves in Settings. */
function DeleteStudent({ student, onDeleted }: { student: Found; onDeleted: () => void }) {
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: () =>
      api(`/students/${student.id}`, { method: "DELETE", body: { confirm: "DELETE" } }),
    onSuccess: onDeleted,
  });
  return (
    <Section
      title="Delete account"
      description={`Only when the request came from ${student.email ?? "the student"}. It removes their profile, answers, progress, fitness and groups, and ends Pro without a refund. Purchase records stay, without their name. It can't be undone.`}
      className="mt-6"
    >
      <ErrorNote error={remove.error} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (typed === "DELETE") remove.mutate();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="w-56">
          <Label>Type DELETE to confirm</Label>
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <Button
          type="submit"
          variant="danger"
          disabled={typed !== "DELETE" || remove.isPending || remove.isSuccess}
        >
          {remove.isPending ? "Deleting…" : "Delete account"}
        </Button>
      </form>
    </Section>
  );
}

function StudentBilling({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const billing = useQuery({
    queryKey: ["student-billing", id],
    queryFn: () => api<Billing>(`/students/${id}/billing`),
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["student-billing", id] }),
      // The list shows each student's plan.
      queryClient.invalidateQueries({ queryKey: ["students"] }),
    ]);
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

interface Attribution {
  attribution: {
    method: Method | null;
    creditedAt: string | null;
    lockedAt: string | null;
    heardFrom: string | null;
    heardFromText: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    creator: { id: string; name: string; code: string } | null;
  } | null;
  touches: Array<{
    id: string;
    kind: string;
    applied: boolean;
    createdAt: string;
    detail: Record<string, unknown> | null;
    creator: { id: string; name: string } | null;
  }>;
}

/** Where the student came from, every signal we saw, and a staff override of the creator. */
function StudentSource({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["student-attribution", id],
    queryFn: () => api<Attribution>(`/students/${id}/attribution`),
  });
  const creators = useQuery({
    queryKey: ["creators", "names"],
    queryFn: () =>
      api<{ creators: Array<{ id: string; name: string; status: string }> }>("/creators"),
  });
  const set = useMutation({
    mutationFn: (body: { creatorId: string | null; note: string }) =>
      api(`/students/${id}/creator`, { method: "PUT", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["student-attribution", id] }),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    set.mutate({
      creatorId: String(form.get("creatorId") ?? "") || null,
      note: String(form.get("note") ?? "").trim(),
    });
  }
  const a = data.data?.attribution;
  return (
    <Section title="Where they came from" className="mt-6">
      <ErrorNote error={data.error ?? set.error} />
      <Card className="mb-3 p-4 text-sm">
        <p>
          <strong>Creator:</strong> {a?.creator ? `${a.creator.name} (${a.creator.code})` : "none"}
          {a?.method ? ` · by ${METHOD_LABEL[a.method]}` : ""}
          {a?.lockedAt ? " · final" : ""}
        </p>
        <p>
          <strong>Said they heard from:</strong> {a?.heardFrom ?? "not answered"}
          {a?.heardFromText ? ` (“${a.heardFromText}”)` : ""}
        </p>
        <p>
          <strong>Install tags:</strong>{" "}
          {[a?.utmSource, a?.utmMedium, a?.utmCampaign].filter(Boolean).join(" / ") || "none"}
        </p>
        {data.data?.touches.length ? (
          <ul className="mt-2 border-t border-border pt-2 text-xs text-text-muted">
            {data.data.touches.map((t) => (
              <li key={t.id}>
                <When value={t.createdAt} /> · {t.kind.toLowerCase().replace("_", " ")}
                {t.creator ? ` → ${t.creator.name}` : ""} · {t.applied ? "applied" : "not applied"}
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="w-56">
          <Label>Credit to</Label>
          <Select name="creatorId" defaultValue={a?.creator?.id ?? ""}>
            <option value="">No creator</option>
            {creators.data?.creators
              .filter((c) => c.status === "ACTIVE" || c.id === a?.creator?.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
        </label>
        <label className="min-w-56 flex-1">
          <Label hint="required, kept in the audit log">Why</Label>
          <Input
            name="note"
            required
            minLength={3}
            placeholder="Student wrote in: joined from Asha's video"
          />
        </label>
        <Button type="submit" disabled={set.isPending}>
          Set creator
        </Button>
      </form>
      <p className="mt-1 text-xs text-text-muted">
        Staff credit always counts and pays. Moving a student cancels the earlier creator’s unpaid
        earnings for them.
      </p>
    </Section>
  );
}

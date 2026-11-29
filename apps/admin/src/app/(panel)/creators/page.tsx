"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, Button, ErrorNote, Input, Label, PageHeader, Toggle } from "@/components/ui";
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

const col = columnHelper<Creator>();

/**
 * YouTubers and community promoters. Students are credited to the first creator whose code or
 * link they used; the monthly numbers are what a payout is worked out from.
 */
export default function CreatorsPage() {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(thisMonth);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const creators = useQuery({
    queryKey: ["creators", month],
    queryFn: () => api<{ month: string; creators: Creator[] }>(`/creators?month=${month}`),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/creators/${id}`, { method: "PATCH", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["creators"] }),
  });
  const list = useMemo(() => creators.data?.creators ?? [], [creators.data]);
  const selected = list.find((c) => c.id === openId) ?? null;
  const total = (key: keyof Creator["stats"]) => list.reduce((n, c) => n + c.stats[key], 0);

  const columns = useMemo<DataTableColumn<Creator>[]>(
    () => [
      col.accessor("name", {
        header: "Creator",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.name}</p>
            <p className="text-xs text-text-muted">{row.original.revShareBps / 100}% share</p>
          </div>
        ),
      }),
      col.accessor((c) => c.coupons.map((k) => k.code).join(", "), {
        id: "codes",
        header: "Codes",
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.coupons.length ? (
              row.original.coupons.map((k) => (
                <Badge key={k.id} tone={k.isActive ? "good" : "neutral"}>
                  {k.code}
                </Badge>
              ))
            ) : (
              <span className="text-xs text-text-muted">no code yet</span>
            )}
          </div>
        ),
      }),
      col.accessor((c) => c.stats.students, {
        id: "students",
        header: "Students",
        meta: { align: "end" },
      }),
      col.accessor((c) => c.stats.newStudents, {
        id: "new",
        header: "New this month",
        meta: { align: "end" },
      }),
      col.accessor((c) => c.stats.redemptions, {
        id: "redemptions",
        header: "Codes used",
        meta: { align: "end" },
      }),
      col.accessor((c) => c.stats.purchases, {
        id: "purchases",
        header: "Plans bought",
        meta: { align: "end" },
      }),
      col.accessor((c) => c.stats.revenuePaise, {
        id: "revenue",
        header: "Revenue",
        meta: { align: "end", csv: (v) => Number(v) / 100 },
        cell: ({ getValue }) => rupees(getValue()),
      }),
      col.accessor((c) => c.stats.sharePaise, {
        id: "share",
        header: "Their share",
        meta: { align: "end", csv: (v) => Number(v) / 100 },
        cell: ({ getValue }) => <span className="font-semibold">{rupees(getValue())}</span>,
      }),
      col.accessor((c) => (c.isActive ? "Active" : "Paused"), {
        id: "active",
        header: "Active",
        meta: { filter: "select", align: "center" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isActive}
            label={`${row.original.name} active`}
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
        title="Creators"
        description="YouTubers and community promoters. Students are credited to the first creator whose code or link they used. Revenue counts plans bought in the month by those students, at the price paid (refunds excluded); renewals in later months are not counted yet."
        actions={
          <>
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="w-40"
              aria-label="Month"
            />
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
            hint: `${list.filter((c) => c.isActive).length} active`,
          },
          { label: "New students", value: total("newStudents"), hint: `in ${month}`, tone: "good" },
          { label: "Plans bought", value: total("purchases"), hint: "by their students" },
          { label: "Revenue", value: rupees(total("revenuePaise")), hint: "price paid" },
          {
            label: "To pay out",
            value: rupees(total("sharePaise")),
            hint: "creators' share",
            tone: total("sharePaise") ? "warn" : undefined,
          },
        ]}
      />
      <ErrorNote error={patch.error} />
      <DataTable
        tableId="creators"
        columns={columns}
        data={list}
        getRowId={(c) => c.id}
        onRowClick={(c) => setOpenId(c.id)}
        rowLabel={(c) => c.name}
        rowClassName={(c) => (c.isActive ? undefined : "opacity-60")}
        initialSorting={[{ id: "share", desc: true }]}
        searchPlaceholder="Search creators"
        isLoading={creators.isLoading}
        error={creators.error}
        onRetry={() => void creators.refetch()}
        exportName={`creators-${month}`}
        empty={{
          title: "No creators yet",
          description: "Add a creator, then give them a coupon code on the Coupons page.",
        }}
      />
      {selected ? (
        <Modal
          size="md"
          title={selected.name}
          subtitle={`${selected.revShareBps / 100}% of revenue · ${month}`}
          badges={
            <Badge tone={selected.isActive ? "good" : "neutral"}>
              {selected.isActive ? "active" : "paused"}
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
              {selected.isActive ? "Pause" : "Resume"}
            </Button>
          }
        >
          <Section title={`This month (${month})`}>
            <Details
              columns={2}
              items={[
                { label: "Students credited", value: selected.stats.students },
                { label: "New students", value: selected.stats.newStudents },
                { label: "Codes used", value: selected.stats.redemptions },
                { label: "Plans bought", value: selected.stats.purchases },
                { label: "Revenue", value: rupees(selected.stats.revenuePaise) },
                {
                  label: "Their share",
                  value: <strong>{rupees(selected.stats.sharePaise)}</strong>,
                },
              ]}
            />
          </Section>
          <Section title="Contact">
            <Details
              columns={2}
              items={[
                { label: "Contact", value: selected.contact ?? "—" },
                {
                  label: "Channel",
                  value: selected.channelUrl ? (
                    <a
                      href={selected.channelUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent"
                    >
                      Open <ExternalLink size={13} aria-hidden />
                    </a>
                  ) : (
                    "—"
                  ),
                },
              ]}
            />
          </Section>
          <Section title="Codes">
            {selected.coupons.length ? (
              <div className="flex flex-wrap gap-1.5">
                {selected.coupons.map((k) => (
                  <Badge key={k.id} tone={k.isActive ? "good" : "neutral"}>
                    {k.code}
                    {k.isActive ? "" : " (off)"}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-text-muted">
                No code yet: create one on the Coupons page and link it to this creator.
              </p>
            )}
          </Section>
        </Modal>
      ) : null}
      {adding ? <NewCreatorModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function NewCreatorModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/creators", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["creators"] });
      onClose();
    },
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
            Add creator
          </Button>
        </>
      }
    >
      <form id="new-creator" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className="sm:col-span-2">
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
      </form>
    </Modal>
  );
}

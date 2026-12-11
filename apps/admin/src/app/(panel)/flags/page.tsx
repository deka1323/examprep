"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Progress, Section, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Textarea,
  Toggle,
} from "@/components/ui";
import { api } from "@/lib/api";

type Audience = "ALL" | "PRO" | "BASIC";
interface Rules {
  rolloutPct: number;
  minAppBuild: number | null;
  audience: Audience;
  userIds: string[];
}
interface Flag {
  key: string;
  description: string | null;
  enabled: boolean;
  rules: Rules;
  updatedAt: string;
}

const AUDIENCE: Record<Audience, string> = {
  ALL: "Everyone",
  PRO: "Pro only",
  BASIC: "Basic only",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const col = columnHelper<Flag>();

/** Who sees a flag, in one line. */
function reach(flag: Flag) {
  if (!flag.enabled) return "Nobody (off)";
  const parts = [AUDIENCE[flag.rules.audience]];
  if (flag.rules.rolloutPct < 100) parts.push(`${flag.rules.rolloutPct}% of them`);
  if (flag.rules.minAppBuild) parts.push(`build ${flag.rules.minAppBuild}+`);
  if (flag.rules.userIds.length) parts.push(`+ ${flag.rules.userIds.length} tester(s)`);
  return parts.join(" · ");
}

/**
 * Feature flags: features ship in the app switched off and are switched on here, for everyone,
 * a share of students, Pro or Basic only, or named testers first — and off again, with no release.
 */
export default function FlagsPage() {
  const queryClient = useQueryClient();
  const flags = useQuery({
    queryKey: ["flags"],
    queryFn: () => api<{ flags: Flag[] }>("/flags").then((r) => r.flags),
  });
  const [adding, setAdding] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const patch = useMutation({
    mutationFn: ({ key, body }: { key: string; body: Record<string, unknown> }) =>
      api(`/flags/${key}`, { method: "PATCH", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["flags"] }),
  });
  const rows = useMemo(() => flags.data ?? [], [flags.data]);
  const selected = rows.find((f) => f.key === openKey) ?? null;

  const columns = useMemo<DataTableColumn<Flag>[]>(
    () => [
      col.accessor("key", {
        header: "Flag",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <div className="font-mono font-semibold">{row.original.key}</div>
            {row.original.description ? (
              <div className="text-xs text-text-muted">{row.original.description}</div>
            ) : null}
          </div>
        ),
      }),
      col.accessor(reach, { id: "reach", header: "Who gets it" }),
      col.accessor((f) => (f.enabled ? f.rules.rolloutPct : 0), {
        id: "rollout",
        header: "Rollout",
        meta: { align: "end" },
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-2">
            <span className="tabular-nums">
              {row.original.enabled ? row.original.rules.rolloutPct : 0}%
            </span>
            <div className="w-20">
              <Progress
                value={row.original.enabled ? row.original.rules.rolloutPct : 0}
                max={100}
                tone="accent"
                showText={false}
              />
            </div>
          </div>
        ),
      }),
      col.accessor("updatedAt", {
        header: "Changed",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
      col.accessor((f) => (f.enabled ? "On" : "Off"), {
        id: "enabled",
        header: "On",
        meta: { filter: "select", align: "center" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.enabled}
            label={`${row.original.key} on`}
            disabled={patch.isPending}
            onChange={(enabled) => patch.mutate({ key: row.original.key, body: { enabled } })}
          />
        ),
      }),
    ],
    [patch],
  );

  return (
    <>
      <PageHeader
        title="Feature flags"
        description="Ship a feature in a build switched off, then switch it on here once enough students have that build. Set the oldest build that has the code, so older builds never see it. Changes reach the app within a few minutes (on its next launch or return to the foreground)."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            New flag
          </Button>
        }
      />
      <StatStrip
        items={[
          { label: "Flags", value: rows.length },
          {
            label: "On for everyone",
            value: rows.filter(
              (f) => f.enabled && f.rules.rolloutPct === 100 && f.rules.audience === "ALL",
            ).length,
            tone: "good",
          },
          {
            label: "Rolling out",
            value: rows.filter(
              (f) => f.enabled && (f.rules.rolloutPct < 100 || f.rules.audience !== "ALL"),
            ).length,
            hint: "a share or one plan",
            tone: "warn",
          },
          { label: "Off", value: rows.filter((f) => !f.enabled).length },
        ]}
      />
      <ErrorNote error={patch.error} />
      <DataTable
        tableId="flags"
        columns={columns}
        data={rows}
        getRowId={(f) => f.key}
        onRowClick={(f) => setOpenKey(f.key)}
        rowLabel={(f) => f.key}
        rowClassName={(f) => (f.enabled ? undefined : "opacity-60")}
        searchPlaceholder="Search flags"
        isLoading={flags.isLoading}
        error={flags.error}
        onRetry={() => void flags.refetch()}
        exportName="feature-flags"
        empty={{ title: "No feature flags yet" }}
      />
      {adding ? <FlagModal onClose={() => setAdding(false)} /> : null}
      {selected ? <FlagModal flag={selected} onClose={() => setOpenKey(null)} /> : null}
    </>
  );
}

function FlagModal({ flag, onClose }: { flag?: Flag; onClose: () => void }) {
  const queryClient = useQueryClient();
  const editing = flag !== undefined;
  const [enabled, setEnabled] = useState(flag?.enabled ?? false);
  const [pct, setPct] = useState(flag?.rules.rolloutPct ?? 100);
  const [testerError, setTesterError] = useState<string | null>(null);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["flags"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      editing
        ? api(`/flags/${flag.key}`, { method: "PATCH", body })
        : api("/flags", { method: "POST", body }),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: () => api(`/flags/${flag?.key}`, { method: "DELETE" }),
    onSuccess: done,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const userIds = text(form, "userIds")
      .split(/[\s,]+/)
      .filter(Boolean);
    const bad = userIds.find((id) => !UUID.test(id));
    if (bad) {
      setTesterError(`"${bad}" isn't a student id`);
      return;
    }
    setTesterError(null);
    const rules: Rules = {
      rolloutPct: pct,
      minAppBuild: text(form, "minAppBuild") ? Number(text(form, "minAppBuild")) : null,
      audience: text(form, "audience") as Audience,
      userIds: [...new Set(userIds)],
    };
    const body = { description: text(form, "description"), enabled, rules };
    save.mutate(editing ? body : { key: text(form, "key"), ...body });
  }

  return (
    <Modal
      size="lg"
      title={editing ? <span className="font-mono">{flag.key}</span> : "New feature flag"}
      subtitle={editing ? reach(flag) : "The app reads it by its key, so it can't be renamed."}
      badges={
        editing ? (
          <Badge tone={flag.enabled ? "good" : "neutral"}>{flag.enabled ? "on" : "off"}</Badge>
        ) : undefined
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={save.error ?? remove.error} />
          {editing ? (
            <Button
              variant="danger"
              className="mr-auto"
              disabled={remove.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Delete "${flag.key}"? Builds that still read it will treat it as off.`,
                  )
                )
                  remove.mutate();
              }}
            >
              Delete
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="flag" variant="primary" disabled={save.isPending}>
            {editing ? "Save" : "Create flag"}
          </Button>
        </>
      }
    >
      <form id="flag" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {editing ? null : (
          <label>
            <Label hint="e.g. mock_tests">Key</Label>
            <Input
              name="key"
              required
              pattern="[a-z][a-z0-9_]{1,62}"
              title="lowercase letters, digits and _, starting with a letter"
              className="font-mono"
            />
          </label>
        )}
        <label className={editing ? "sm:col-span-2" : undefined}>
          <Label>What it switches</Label>
          <Input
            name="description"
            required
            maxLength={300}
            defaultValue={flag?.description ?? ""}
          />
        </label>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Toggle checked={enabled} label="Flag on" onChange={setEnabled} />
          <span className="text-sm">{enabled ? "On" : "Off: nobody gets it"}</span>
        </div>
        <div className="sm:col-span-2">
          <Section
            title="Who gets it"
            description="Testers get it first; then the audience, in the share you set. A student who's in at 10% stays in at 50%."
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <label>
                <Label>Audience</Label>
                <Select name="audience" defaultValue={flag?.rules.audience ?? "ALL"}>
                  {(Object.keys(AUDIENCE) as Audience[]).map((a) => (
                    <option key={a} value={a}>
                      {AUDIENCE[a]}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <Label hint={`${pct}%`}>Share of them</Label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={pct}
                  onChange={(e) => setPct(Number(e.target.value))}
                  className="mt-2 w-full accent-accent"
                />
              </label>
              <label>
                <Label hint="has the code">Oldest build</Label>
                <Input
                  name="minAppBuild"
                  type="number"
                  min="1"
                  defaultValue={flag?.rules.minAppBuild ?? ""}
                  placeholder="any"
                />
              </label>
              <label className="sm:col-span-3">
                <Label hint="student ids, one per line (Students page)">Testers</Label>
                <Textarea
                  name="userIds"
                  rows={3}
                  className="font-mono text-xs"
                  defaultValue={flag?.rules.userIds.join("\n") ?? ""}
                />
              </label>
              {testerError ? (
                <p className="text-sm text-wrong sm:col-span-3">{testerError}</p>
              ) : null}
            </div>
          </Section>
        </div>
      </form>
    </Modal>
  );
}

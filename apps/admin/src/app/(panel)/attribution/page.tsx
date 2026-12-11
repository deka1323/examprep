"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { StatStrip } from "@/components/display";
import { Card, ErrorNote, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { METHOD_LABEL, type Method } from "@/lib/creators";

interface Row {
  key: string | null;
  label: string | null;
  signups: number;
  pro: number;
}
interface Sources {
  from: string;
  to: string;
  guests: number;
  byCredit: Row[];
  byCreator: Row[];
  byHeardFrom: Row[];
  byCampaign: Row[];
}

const HEARD: Record<string, string> = {
  YOUTUBE: "YouTube",
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  TELEGRAM: "Telegram",
  WHATSAPP: "WhatsApp",
  FRIEND: "A friend",
  PLAY_STORE: "Play Store search",
  COACHING: "Coaching centre",
  OTHER: "Other",
  NOT_ASKED: "Not answered yet",
};

const day = (d: Date) => d.toISOString().slice(0, 10);

function Breakdown({
  title,
  rows,
  label,
  href,
}: {
  title: string;
  rows: Row[];
  label: (r: Row) => string;
  href?: (r: Row) => string;
}) {
  const total = rows.reduce((n, r) => n + r.signups, 0);
  return (
    <Card className="p-5">
      <h3 className="mb-3 font-semibold">{title}</h3>
      {rows.length ? (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-text-muted uppercase">
            <tr>
              <th className="py-1">Source</th>
              <th className="py-1 text-right">Signups</th>
              <th className="py-1 text-right">Share</th>
              <th className="py-1 text-right">Pro</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.key}-${r.label}`} className="border-t border-border">
                <td className="py-1.5">
                  {href ? (
                    <Link href={href(r)} className="text-accent hover:underline">
                      {label(r)}
                    </Link>
                  ) : (
                    label(r)
                  )}
                </td>
                <td className="py-1.5 text-right tabular-nums">{r.signups}</td>
                <td className="py-1.5 text-right text-text-muted tabular-nums">
                  {total ? Math.round((r.signups / total) * 100) : 0}%
                </td>
                <td className="py-1.5 text-right tabular-nums">
                  {r.pro}{" "}
                  <span className="text-xs text-text-muted">
                    ({r.signups ? Math.round((r.pro / r.signups) * 100) : 0}%)
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-text-muted">No signups in this period.</p>
      )}
    </Card>
  );
}

/** Where signups came from: creator credit, what students said, and the install's tags. */
export default function AttributionPage() {
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(() => day(new Date()));
  const sources = useQuery({
    queryKey: ["attribution-sources", from, to],
    queryFn: () => api<Sources>(`/attribution/sources?from=${from}&to=${to}`),
  });
  const data = sources.data;
  const signups = data?.byCredit.reduce((n, r) => n + r.signups, 0) ?? 0;
  const pro = data?.byCredit.reduce((n, r) => n + r.pro, 0) ?? 0;
  const credited =
    data?.byCredit.filter((r) => r.key !== "NONE").reduce((n, r) => n + r.signups, 0) ?? 0;
  return (
    <>
      <PageHeader
        title="Where students come from"
        description="Every signup in the period by source. Creator credit comes from their link (Play install referrer), their code, a staff decision, the student's own answer to “Where did you hear about us?”, or a probable link tap. Students without a creator still answer the question, so other channels show up too."
        actions={
          <>
            <Input
              type="date"
              value={from}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
              className="w-40"
              aria-label="From"
            />
            <Input
              type="date"
              value={to}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              className="w-40"
              aria-label="To"
            />
          </>
        }
      />
      <ErrorNote error={sources.error} />
      <StatStrip
        items={[
          { label: "Signups", value: signups, hint: "real accounts" },
          {
            label: "Pro",
            value: pro,
            hint: signups ? `${Math.round((pro / signups) * 100)}% of signups` : undefined,
            tone: "good",
          },
          {
            label: "Credited to a creator",
            value: credited,
            hint: signups ? `${Math.round((credited / signups) * 100)}%` : undefined,
          },
          { label: "Guests", value: data?.guests ?? 0, hint: "opened the app, not signed up" },
        ]}
      />
      {data ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Breakdown
            title="By creator"
            rows={data.byCreator}
            label={(r) => r.label ?? "?"}
            href={(r) => `/creators/${r.key}`}
          />
          <Breakdown
            title="How the creator credit was decided"
            rows={data.byCredit}
            label={(r) =>
              r.key === "NONE" ? "No creator" : (METHOD_LABEL[r.key as Method] ?? r.key ?? "?")
            }
          />
          <Breakdown
            title="“Where did you hear about us?”"
            rows={data.byHeardFrom}
            label={(r) => HEARD[r.key ?? ""] ?? r.key ?? "?"}
          />
          <Breakdown
            title="Install tags (source / campaign)"
            rows={data.byCampaign}
            label={(r) => r.key ?? "?"}
          />
        </div>
      ) : null}
    </>
  );
}

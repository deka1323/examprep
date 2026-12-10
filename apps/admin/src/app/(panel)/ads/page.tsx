"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Gift, MousePointerClick, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { StatStrip, Tabs } from "@/components/display";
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

type Placement = "HOME_BANNER" | "LIST_BANNER" | "AFTER_SET" | "SESSION_BREAK" | "REWARDED";
interface AdsConfig {
  enabled: boolean;
  testMode: boolean;
  units: { banner: string | null; interstitial: string | null; rewarded: string | null };
  placements: Record<Placement, boolean>;
  afterSetMinGapMinutes: number;
  afterSetPerDay: number;
  sessionBreakMinutes: number;
  rewardedPerDay: number;
  rewardedQuestions: number;
}
interface Report {
  from: string;
  to: string;
  stats: Array<{ date: string; placement: Placement; event: string; count: number; users: number }>;
  rewards: Array<{ date: string; grants: number; students: number; questions: number }>;
  audience: { signedIn: number; pro: number };
}

const PLACEMENTS: Array<[Placement, string, string]> = [
  ["HOME_BANNER", "Home banner", "A small banner on Home, below the day's practice."],
  [
    "LIST_BANNER",
    "List banners",
    "At the end of lists: quizzes, mock tests, previous papers, notes.",
  ],
  ["AFTER_SET", "After a finished set", "Full screen, muted, on the result screen only."],
  [
    "SESSION_BREAK",
    "Session break",
    "One longer ad after a long stretch of use, at the next result screen.",
  ],
  [
    "REWARDED",
    "Rewarded: more questions",
    "Offered when the day's free questions run out. The student chooses it.",
  ],
];
const UNITS: Array<[keyof AdsConfig["units"], string]> = [
  ["banner", "Banner ad unit"],
  ["interstitial", "Interstitial ad unit"],
  ["rewarded", "Rewarded ad unit"],
];
const NUMBERS: Array<[keyof AdsConfig, string, string]> = [
  ["afterSetMinGapMinutes", "Minutes between full-screen ads", "at least"],
  ["afterSetPerDay", "Full-screen ads a day", "per student, at most"],
  ["sessionBreakMinutes", "Session break after (minutes)", "of continuous use"],
  ["rewardedPerDay", "Rewarded ads a day", "per student, at most"],
  ["rewardedQuestions", "Questions per rewarded ad", "added to today's free questions"],
];

export default function AdsPage() {
  const [tab, setTab] = useState<"report" | "settings">("report");
  return (
    <div>
      <PageHeader
        title="Ads"
        description="Ads show to Basic students only, never during questions, notes, revision or live quizzes. Earnings are in the AdMob console; this page has the rules and what the app showed."
      />
      <Tabs
        label="Ads"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "report", label: "Report" },
          { id: "settings", label: "Settings" },
        ]}
      />
      {tab === "report" ? <AdsReport /> : <AdsSettings />}
    </div>
  );
}

function AdsReport() {
  const [days, setDays] = useState("30");
  const [today] = useState(() => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10));
  const fromDate = new Date(`${today}T00:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - (Number(days) - 1));
  const from = fromDate.toISOString().slice(0, 10);
  const report = useQuery({
    queryKey: ["ads-report", from, today],
    queryFn: () => api<Report>(`/ads/report?from=${from}&to=${today}`),
  });
  const r = report.data;
  const sum = (event: string, placement?: Placement) =>
    (r?.stats ?? [])
      .filter((s) => s.event === event && (!placement || s.placement === placement))
      .reduce((a, s) => a + s.count, 0);
  const shown = sum("SHOWN");
  const clicked = sum("CLICKED");

  return (
    <>
      <div className="mb-4 flex items-end gap-3">
        <div>
          <Label>Period</Label>
          <Select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1">Today</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </Select>
        </div>
      </div>
      <ErrorNote error={report.error} />
      {r ? (
        <>
          <StatStrip
            items={[
              { label: "Ads shown", value: shown.toLocaleString("en-IN"), Icon: Eye },
              {
                label: "Clicks",
                value: clicked.toLocaleString("en-IN"),
                hint: shown ? `${((clicked / shown) * 100).toFixed(1)}% of shown` : undefined,
                Icon: MousePointerClick,
              },
              {
                label: "Failed to load",
                value: sum("FAILED").toLocaleString("en-IN"),
                tone: sum("FAILED") > shown ? "warn" : "neutral",
                Icon: TriangleAlert,
              },
              {
                label: "Rewards (verified)",
                value: r.rewards.reduce((a, x) => a + x.grants, 0),
                hint: `${r.rewards.reduce((a, x) => a + x.questions, 0)} questions added`,
                Icon: Gift,
              },
              {
                label: "Basic students",
                value: Math.max(0, r.audience.signedIn - r.audience.pro).toLocaleString("en-IN"),
                hint: `${r.audience.pro} on Pro (no ads)`,
              },
            ]}
          />
          <Card className="mb-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-text-muted">
                  <th className="p-3 font-semibold">Placement</th>
                  <th className="p-3 text-right font-semibold">Requested</th>
                  <th className="p-3 text-right font-semibold">Shown</th>
                  <th className="p-3 text-right font-semibold">Clicked</th>
                  <th className="p-3 text-right font-semibold">Failed</th>
                  <th className="p-3 text-right font-semibold">Fill rate</th>
                </tr>
              </thead>
              <tbody>
                {PLACEMENTS.map(([p, label]) => {
                  const requested = sum("REQUESTED", p);
                  const s = sum("SHOWN", p);
                  return (
                    <tr key={p} className="border-b border-border last:border-0">
                      <td className="p-3">{label}</td>
                      <td className="p-3 text-right tabular-nums">{requested || "—"}</td>
                      <td className="p-3 text-right tabular-nums">{s}</td>
                      <td className="p-3 text-right tabular-nums">{sum("CLICKED", p)}</td>
                      <td className="p-3 text-right tabular-nums">{sum("FAILED", p)}</td>
                      <td className="p-3 text-right tabular-nums">
                        {requested ? `${Math.round((s / requested) * 100)}%` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
          <h2 className="mb-2 font-semibold">By day</h2>
          {r.stats.length === 0 ? (
            <EmptyState title="No ads shown in this period">
              Ads are off, or no Basic student has seen one yet.
            </EmptyState>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-text-muted">
                    <th className="p-3 font-semibold">Day</th>
                    <th className="p-3 text-right font-semibold">Shown</th>
                    <th className="p-3 text-right font-semibold">Students</th>
                    <th className="p-3 text-right font-semibold">Clicked</th>
                    <th className="p-3 text-right font-semibold">Rewards</th>
                  </tr>
                </thead>
                <tbody>
                  {[...new Set(r.stats.map((s) => s.date))].reverse().map((date) => {
                    const of = (event: string) =>
                      r.stats.filter((s) => s.date === date && s.event === event);
                    return (
                      <tr key={date} className="border-b border-border last:border-0">
                        <td className="p-3">
                          {new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN")}
                        </td>
                        <td className="p-3 text-right tabular-nums">
                          {of("SHOWN").reduce((a, s) => a + s.count, 0)}
                        </td>
                        <td className="p-3 text-right tabular-nums">
                          {Math.max(0, ...of("SHOWN").map((s) => s.users))}
                        </td>
                        <td className="p-3 text-right tabular-nums">
                          {of("CLICKED").reduce((a, s) => a + s.count, 0)}
                        </td>
                        <td className="p-3 text-right tabular-nums">
                          {r.rewards.find((x) => x.date === date)?.grants ?? 0}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </>
      ) : null}
    </>
  );
}

function AdsSettings() {
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: ["ads-config"],
    queryFn: () => api<{ value: AdsConfig; isDefault: boolean }>("/ads/config"),
  });
  const [draft, setDraft] = useState<AdsConfig | null>(null);
  const value = draft ?? config.data?.value;
  const save = useMutation({
    mutationFn: (body: AdsConfig) => api("/ads/config", { method: "PUT", body }),
    onSuccess: () => {
      setDraft(null);
      return queryClient.invalidateQueries({ queryKey: ["ads-config"] });
    },
  });
  if (!value) return <ErrorNote error={config.error} />;
  const set = (patch: Partial<AdsConfig>) => setDraft({ ...value, ...patch });

  return (
    <div className="space-y-5">
      <ErrorNote error={save.error} />
      <Card className="space-y-3 p-4">
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          <span className="font-semibold">Show ads to Basic students</span>
          {value.enabled ? <Badge tone="good">on</Badge> : <Badge>off</Badge>}
        </label>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={value.testMode}
            onChange={(e) => set({ testMode: e.target.checked })}
          />
          <span>
            Test ads only{" "}
            <span className="text-text-muted">
              (Google&apos;s sample ads; keep on until the app is live, and never tap your own real
              ads)
            </span>
          </span>
        </label>
      </Card>

      <Card className="space-y-3 p-4">
        <p className="font-semibold">AdMob ad units</p>
        <p className="text-sm text-text-muted">
          From AdMob → Apps → Examprep → Ad units. Set the rewarded unit&apos;s server-side
          verification URL to https://YOUR-API-DOMAIN/billing/admob/reward.
        </p>
        {UNITS.map(([key, label]) => (
          <div key={key}>
            <Label>{label}</Label>
            <Input
              placeholder="ca-app-pub-0000000000000000/0000000000"
              value={value.units[key] ?? ""}
              onChange={(e) =>
                set({ units: { ...value.units, [key]: e.target.value.trim() || null } })
              }
            />
          </div>
        ))}
      </Card>

      <Card className="divide-y divide-border">
        {PLACEMENTS.map(([key, label, hint]) => (
          <label key={key} className="flex items-start gap-3 p-3">
            <input
              type="checkbox"
              className="mt-1"
              checked={value.placements[key]}
              onChange={(e) =>
                set({ placements: { ...value.placements, [key]: e.target.checked } })
              }
            />
            <span>
              <span className="font-medium">{label}</span>
              <span className="block text-sm text-text-muted">{hint}</span>
            </span>
          </label>
        ))}
      </Card>

      <Card className="grid gap-4 p-4 sm:grid-cols-2">
        {NUMBERS.map(([key, label, hint]) => (
          <div key={key}>
            <Label hint={hint}>{label}</Label>
            <Input
              type="number"
              className="w-28"
              value={String(value[key])}
              onChange={(e) => set({ [key]: Number(e.target.value) } as Partial<AdsConfig>)}
            />
          </div>
        ))}
      </Card>

      <Button
        variant="primary"
        disabled={!draft || save.isPending}
        onClick={() => draft && save.mutate(draft)}
      >
        Save ad settings
      </Button>
      <p className="text-sm text-text-muted">Applies in the app within a few minutes.</p>
    </div>
  );
}

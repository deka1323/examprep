"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { When } from "@/components/display";
import { Badge, Button, Card, ErrorNote, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";

interface OtaUpdate {
  id: string;
  runtimeVersion: string;
  message: string;
  gitSha: string | null;
  status: "ACTIVE" | "ROLLED_BACK" | "EMBEDDED";
  rolloutPct: number;
  undoId: string | null;
  createdAt: string;
  runtime: { appVersion: string; build: number };
  isNewest: boolean;
  /** Phones that have started it, and phones it crashed on (approximate; null: not known). */
  phones: number | null;
  failedPhones: number | null;
}
interface Runtime {
  runtimeVersion: string;
  appVersion: string;
  build: number;
}
type Change =
  { action: "rollout"; rolloutPct: number } | { action: "rollback" } | { action: "embedded" };

const STEPS = [10, 50, 100];

/**
 * Over-the-air updates: published by GitHub Actions, rolled out and taken back here. Only the
 * newest update of each native build can be changed.
 */
export default function OtaPage() {
  const query = useQuery({
    queryKey: ["ota-updates"],
    queryFn: () => api<{ updates: OtaUpdate[]; runtimes: Runtime[] }>("/ota-updates"),
    refetchInterval: 60_000,
  });
  const updates = query.data?.updates ?? [];
  return (
    <>
      <PageHeader
        title="App updates"
        description="Changes to screens, text and pictures, sent to installed apps without a Play release. Phones download an update when the app opens and use it the next time it opens. Start small, watch for crashes, then go further."
      />
      <ErrorNote error={query.error} />
      {query.isSuccess && updates.length === 0 ? (
        <Card className="p-4">
          <p className="text-sm text-text-muted">
            {query.data.runtimes.length
              ? "No updates published yet. Run the “App update” workflow on GitHub to publish one."
              : "No app build can receive updates yet. Build a new APK or Play release first; it appears here by itself."}
          </p>
        </Card>
      ) : null}
      <div className="grid gap-3">
        {updates.map((update) => (
          <UpdateCard key={update.id} update={update} />
        ))}
      </div>
    </>
  );
}

function UpdateCard({ update }: { update: OtaUpdate }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (body: Change) => api(`/ota-updates/${update.id}`, { method: "POST", body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["ota-updates"] }),
  });
  const run = (body: Change, question: string) => {
    if (window.confirm(question)) change.mutate(body);
  };
  const live = update.isNewest && update.status === "ACTIVE";
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className="font-semibold whitespace-pre-line">{update.message}</p>
          <p className="text-xs text-text-muted">
            <When value={update.createdAt} /> · for version {update.runtime.appVersion} (build{" "}
            {update.runtime.build}){update.gitSha ? ` · commit ${update.gitSha.slice(0, 7)}` : ""} ·{" "}
            {update.id.slice(0, 8)}
          </p>
          <p className="text-sm tabular-nums">
            {update.phones === null
              ? "Phone counts are not available"
              : `Started on about ${update.phones} ${update.phones === 1 ? "phone" : "phones"}`}
            {update.failedPhones ? (
              <span className="font-semibold text-wrong">
                {" "}
                · crashed at start on about {update.failedPhones}
              </span>
            ) : null}
          </p>
        </div>
        {update.status === "ROLLED_BACK" ? (
          <Badge tone="bad">rolled back</Badge>
        ) : update.status === "EMBEDDED" ? (
          <Badge tone="bad">back to the installed app</Badge>
        ) : update.isNewest ? (
          <Badge tone={update.rolloutPct === 100 ? "good" : "warn"}>
            {update.rolloutPct === 0 ? "not started" : `${update.rolloutPct}% of phones`}
          </Badge>
        ) : (
          <Badge>replaced</Badge>
        )}
      </div>
      {update.isNewest && update.status !== "EMBEDDED" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {live
            ? STEPS.filter((pct) => pct > update.rolloutPct).map((pct) => (
                <Button
                  key={pct}
                  variant={pct === STEPS.find((p) => p > update.rolloutPct) ? "primary" : undefined}
                  disabled={change.isPending}
                  onClick={() =>
                    run(
                      { action: "rollout", rolloutPct: pct },
                      `Send this update to ${pct === 100 ? "every phone" : `${pct}% of phones`}?`,
                    )
                  }
                >
                  {pct === 100 ? "Send to everyone" : `Send to ${pct}%`}
                </Button>
              ))
            : null}
          {live && update.undoId ? (
            <Button
              variant="danger"
              disabled={change.isPending}
              onClick={() =>
                run(
                  { action: "rollback" },
                  "Take this update back? Phones return to the update before it. This can't be reversed: publish again to bring the change back.",
                )
              }
            >
              Roll back
            </Button>
          ) : null}
          <Button
            variant="danger"
            disabled={change.isPending}
            onClick={() =>
              run(
                { action: "embedded" },
                "Return every phone to the app as it was installed, without any update? This can't be reversed: publish again to send updates.",
              )
            }
          >
            Back to the installed app
          </Button>
        </div>
      ) : null}
      <ErrorNote error={change.error} />
    </Card>
  );
}

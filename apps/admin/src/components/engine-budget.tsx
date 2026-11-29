"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { api } from "@/lib/api";
import type { EngineBudget } from "@/lib/types";

import { Button, Card, ErrorNote, Input, Label } from "./ui";

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");
const usd = (value: number) => `$${value.toFixed(2)}`;

export function useEngineBudget() {
  return useQuery({
    queryKey: ["engine-budget"],
    queryFn: () => api<EngineBudget>("/engine-budget"),
    refetchInterval: 60_000,
  });
}

function Meter({ label, spent, cap }: { label: string; spent: number; cap: number }) {
  const share = cap > 0 ? spent / cap : 0;
  const tone = share >= 1 ? "bg-wrong" : share >= 0.8 ? "bg-caution" : "bg-accent";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="tabular-nums">
          <span className="font-bold">{usd(spent)}</span>
          <span className="text-text-muted"> of {usd(cap)}</span>
        </span>
      </div>
      <div
        className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-surface-muted"
        role="meter"
        aria-label={`${label}: ${usd(spent)} of ${usd(cap)}`}
        aria-valuemin={0}
        aria-valuemax={cap}
        aria-valuenow={Math.min(spent, cap)}
      >
        <div
          className={cx("h-full rounded-full", tone)}
          style={{ width: `${Math.min(share, 1) * 100}%` }}
        />
      </div>
      {share >= 1 ? (
        <p className="mt-1 text-xs font-semibold text-wrong">
          Cap reached: model calls are paused.
        </p>
      ) : share >= 0.8 ? (
        <p className="mt-1 text-xs font-semibold text-caution">Close to the cap.</p>
      ) : null}
    </div>
  );
}

/** Today's and this month's model spend against the caps, with a form to change them. */
export function EngineBudgetCard() {
  const queryClient = useQueryClient();
  const budget = useEngineBudget();
  const [editing, setEditing] = useState(false);
  const save = useMutation({
    mutationFn: (body: { dailyUsd: number; monthlyUsd: number }) =>
      api("/engine-budget", { method: "PUT", body }),
    onSuccess: () => {
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["engine-budget"] });
    },
  });
  const data = budget.data;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      dailyUsd: Number(form.get("dailyUsd")),
      monthlyUsd: Number(form.get("monthlyUsd")),
    });
  }

  return (
    <Card className="mb-6 p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">Spending limits</h2>
        {data && !editing ? (
          <Button className="h-8" onClick={() => setEditing(true)}>
            Change limits
          </Button>
        ) : null}
      </div>
      <ErrorNote error={budget.error ?? save.error} />
      {data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Meter label="Today (India time)" spent={data.spentTodayUsd} cap={data.dailyUsd} />
            <Meter label="This month" spent={data.spentThisMonthUsd} cap={data.monthlyUsd} />
          </div>
          <p className="mt-3 text-sm text-text-muted">
            Every engine run stops before a model call once a cap is reached, and carries on when
            there is room again. Scheduled runs use the Batch API at half price
            {data.batchSpentThisMonthUsd > 0
              ? ` (${usd(data.batchSpentThisMonthUsd)} of this month's spend).`
              : "."}
            {data.isDefault ? " These are the default limits." : null}
          </p>
          {editing ? (
            <form
              onSubmit={submit}
              className="mt-4 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto_auto]"
            >
              <label>
                <Label>Per day (US$)</Label>
                <Input
                  name="dailyUsd"
                  type="number"
                  min={0.5}
                  step={0.5}
                  defaultValue={data.dailyUsd}
                  required
                />
              </label>
              <label>
                <Label>Per month (US$)</Label>
                <Input
                  name="monthlyUsd"
                  type="number"
                  min={1}
                  step={1}
                  defaultValue={data.monthlyUsd}
                  required
                />
              </label>
              <Button type="submit" variant="primary" disabled={save.isPending}>
                Save
              </Button>
              <Button onClick={() => setEditing(false)}>Cancel</Button>
            </form>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

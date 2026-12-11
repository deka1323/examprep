"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Pager } from "@/components/pager";
import { Badge, Card, ErrorNote, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { date, EARNING, METHOD, rupees, type EarningStatus } from "@/lib/format";

interface Earning {
  id: string;
  kind: "SIGNUP" | "PRO" | "ADJUSTMENT";
  method: string;
  amountPaise: number;
  status: EarningStatus;
  eventAt: string;
  payableAt: string;
  reason: string | null;
  payout: { reference: string; paidOn: string } | null;
  student: string;
}

/** Every amount earned, and where it stands. */
export default function EarningsPage() {
  const [status, setStatus] = useState<"" | EarningStatus>("");
  const [page, setPage] = useState(0);
  const earnings = useQuery({
    queryKey: ["earnings", status, page],
    queryFn: () =>
      api<{ total: number; earnings: Earning[] }>(
        `/earnings?page=${page}${status ? `&status=${status}` : ""}`,
      ),
  });
  const rows = earnings.data?.earnings ?? [];
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold tracking-tight">Earnings</h1>
      <p className="mb-4 text-text-muted">
        On hold: waiting for the refund period. Due: will be in the next payout. Cancelled: the
        student was refunded or credited elsewhere before payment.
      </p>
      <Card className="overflow-hidden">
        <div className="flex items-center gap-3 border-b border-border px-4 py-2">
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(0);
            }}
            className="w-44"
            aria-label="Status"
          >
            <option value="">Everything</option>
            {(Object.keys(EARNING) as EarningStatus[]).map((s) => (
              <option key={s} value={s}>
                {EARNING[s].label}
              </option>
            ))}
          </Select>
          <span className="text-sm text-text-muted">{earnings.data?.total ?? 0} entries</span>
        </div>
        <ErrorNote error={earnings.error} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted text-left text-xs text-text-muted uppercase">
              <tr>
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2">For</th>
                <th className="px-4 py-2">Student</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="px-4 py-2 whitespace-nowrap">{date(e.eventAt)}</td>
                  <td className="px-4 py-2">
                    {e.kind === "SIGNUP"
                      ? "Signup"
                      : e.kind === "PRO"
                        ? "Pro purchase"
                        : "Adjustment"}
                    <p className="text-xs text-text-muted">{e.reason ?? METHOD[e.method]}</p>
                  </td>
                  <td className="px-4 py-2">{e.student}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{rupees(e.amountPaise)}</td>
                  <td className="px-4 py-2">
                    <Badge tone={EARNING[e.status].tone}>{EARNING[e.status].label}</Badge>
                    <p className="text-xs text-text-muted">
                      {e.status === "PENDING"
                        ? `due ${date(e.payableAt)}`
                        : e.payout
                          ? `paid ${date(e.payout.paidOn)}`
                          : ""}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && !earnings.isLoading ? (
          <p className="px-4 py-10 text-center text-text-muted">Nothing here yet.</p>
        ) : null}
        <Pager page={page} total={earnings.data?.total ?? 0} onPage={setPage} />
      </Card>
    </>
  );
}

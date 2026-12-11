"use client";

import { useQuery } from "@tanstack/react-query";

import { Card, ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";
import { date, rupees } from "@/lib/format";

interface Payout {
  id: string;
  amountPaise: number;
  studentsCount: number;
  method: string;
  reference: string;
  paidOn: string;
  payee: string;
}

/** Money sent to the creator, with the bank or UPI reference to check against. */
export default function PayoutsPage() {
  const payouts = useQuery({ queryKey: ["payouts"], queryFn: () => api<Payout[]>("/payouts") });
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold tracking-tight">Payouts</h1>
      <p className="mb-4 text-text-muted">
        Payments we have sent you. The reference is the bank UTR or UPI transaction id.
      </p>
      <ErrorNote error={payouts.error} />
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface-muted text-left text-xs text-text-muted uppercase">
            <tr>
              <th className="px-4 py-2">Paid on</th>
              <th className="px-4 py-2 text-right">Amount</th>
              <th className="px-4 py-2 text-right">Students</th>
              <th className="px-4 py-2">Method</th>
              <th className="px-4 py-2">Reference</th>
              <th className="px-4 py-2">To</th>
            </tr>
          </thead>
          <tbody>
            {payouts.data?.map((p) => (
              <tr key={p.id} className="border-t border-border">
                <td className="px-4 py-2 whitespace-nowrap">{date(p.paidOn)}</td>
                <td className="px-4 py-2 text-right font-semibold tabular-nums">
                  {rupees(p.amountPaise)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{p.studentsCount}</td>
                <td className="px-4 py-2">{p.method}</td>
                <td className="px-4 py-2 font-mono text-xs">{p.reference}</td>
                <td className="px-4 py-2">{p.payee}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {payouts.data && !payouts.data.length ? (
          <p className="px-4 py-10 text-center text-text-muted">No payouts yet.</p>
        ) : null}
      </Card>
    </>
  );
}

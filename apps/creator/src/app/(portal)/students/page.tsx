"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Pager } from "@/components/pager";
import { Badge, Card, ErrorNote, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { date, EARNING, METHOD, rupees, type EarningStatus } from "@/lib/format";

interface Student {
  initials: string;
  district: string | null;
  joinedAt: string;
  signedUp: boolean;
  plan: "BASIC" | "PRO";
  proAt: string | null;
  method: string | null;
  signup: { status: EarningStatus; amountPaise: number } | null;
  pro: { status: EarningStatus; amountPaise: number } | null;
}

function Earned({ e }: { e: Student["signup"] }) {
  if (!e) return <span className="text-xs text-text-muted">—</span>;
  return (
    <Badge tone={EARNING[e.status].tone}>
      {rupees(e.amountPaise)} · {EARNING[e.status].label}
    </Badge>
  );
}

/** Students credited to the creator, shown by initials only (their privacy). */
export default function StudentsPage() {
  const [filter, setFilter] = useState<"all" | "pro" | "basic">("all");
  const [page, setPage] = useState(0);
  const students = useQuery({
    queryKey: ["students", filter, page],
    queryFn: () =>
      api<{ total: number; students: Student[] }>(`/students?filter=${filter}&page=${page}`),
  });
  const rows = students.data?.students ?? [];
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold tracking-tight">Students</h1>
      <p className="mb-4 text-text-muted">
        Everyone credited to you, newest first. For their privacy you see initials and district
        only.
      </p>
      <Card className="overflow-hidden">
        <div className="flex items-center gap-3 border-b border-border px-4 py-2">
          <Select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as typeof filter);
              setPage(0);
            }}
            className="w-40"
            aria-label="Plan"
          >
            <option value="all">All</option>
            <option value="pro">Pro</option>
            <option value="basic">Basic</option>
          </Select>
          <span className="text-sm text-text-muted">{students.data?.total ?? 0} students</span>
        </div>
        <ErrorNote error={students.error} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted text-left text-xs text-text-muted uppercase">
              <tr>
                <th className="px-4 py-2">Student</th>
                <th className="px-4 py-2">Joined</th>
                <th className="px-4 py-2">How</th>
                <th className="px-4 py-2">Plan</th>
                <th className="px-4 py-2">Signup</th>
                <th className="px-4 py-2">Pro</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => (
                <tr key={`${s.joinedAt}-${i}`} className="border-t border-border">
                  <td className="px-4 py-2">
                    <p className="font-medium">{s.initials}</p>
                    <p className="text-xs text-text-muted">{s.district ?? ""}</p>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{date(s.joinedAt)}</td>
                  <td className="px-4 py-2">{s.method ? METHOD[s.method] : "—"}</td>
                  <td className="px-4 py-2">
                    <Badge tone={s.plan === "PRO" ? "accent" : "neutral"}>
                      {s.plan === "PRO" ? "Pro" : "Basic"}
                    </Badge>
                  </td>
                  <td className="px-4 py-2">
                    <Earned e={s.signup} />
                  </td>
                  <td className="px-4 py-2">
                    <Earned e={s.pro} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && !students.isLoading ? (
          <p className="px-4 py-10 text-center text-text-muted">
            No students yet. Share your link!
          </p>
        ) : null}
        <Pager page={page} total={students.data?.total ?? 0} onPage={setPage} />
      </Card>
    </>
  );
}

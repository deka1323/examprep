"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge, Card, ErrorNote, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { Exam } from "@/lib/types";

export default function ExamsPage() {
  const queryClient = useQueryClient();
  const exams = useQuery({ queryKey: ["exams"], queryFn: () => api<Exam[]>("/exams") });
  const save = useMutation({
    mutationFn: ({
      kind,
      id,
      body,
    }: {
      kind: "exams" | "papers";
      id: string;
      body: Record<string, unknown>;
    }) => api(`/${kind}/${id}`, { method: "PATCH", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exams"] }),
  });

  return (
    <>
      <PageHeader
        title="Exams"
        description="Exams and their papers. An exam is hidden from students until it is active; switch exams on once their question banks are ready."
      />
      <ErrorNote error={exams.error ?? save.error} />
      <div className="space-y-3">
        {exams.data?.map((exam) => (
          <Card key={exam.id} className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{exam.nameEn}</p>
                <p className="text-xs text-text-muted">
                  {exam.body.code} · {exam.category.replaceAll("_", " ").toLowerCase()} ·{" "}
                  {exam.code}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <AssameseName
                  value={exam.nameAs}
                  onSave={(nameAs) => save.mutate({ kind: "exams", id: exam.id, body: { nameAs } })}
                />
                <Toggle
                  checked={exam.isActive}
                  label={`${exam.nameEn} active`}
                  onChange={(isActive) =>
                    save.mutate({ kind: "exams", id: exam.id, body: { isActive } })
                  }
                />
              </div>
            </div>
            {exam.papers.length > 1 || exam.papers[0]?.code !== "WRITTEN" ? (
              <ul className="mt-3 space-y-2 border-t border-border pt-3">
                {exam.papers.map((paper) => (
                  <li key={paper.id} className="flex flex-wrap items-center gap-3 pl-4">
                    <span className="min-w-0 flex-1 text-sm">{paper.nameEn}</span>
                    {paper.qualificationLevel ? <Badge>{paper.qualificationLevel}</Badge> : null}
                    <div className="flex items-center gap-3">
                      <AssameseName
                        value={paper.nameAs}
                        onSave={(nameAs) =>
                          save.mutate({ kind: "papers", id: paper.id, body: { nameAs } })
                        }
                      />
                      <Toggle
                        checked={paper.isActive}
                        label={`${paper.nameEn} active`}
                        onChange={(isActive) =>
                          save.mutate({ kind: "papers", id: paper.id, body: { isActive } })
                        }
                      />
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        ))}
      </div>
    </>
  );
}

function AssameseName({
  value,
  onSave,
}: {
  value: string | null;
  onSave: (value: string | null) => void;
}) {
  return (
    <Input
      key={value ?? ""}
      defaultValue={value ?? ""}
      placeholder="অসমীয়া নাম"
      lang="as"
      aria-label="Assamese name"
      className="w-48 font-assamese sm:w-56"
      onBlur={(event) => {
        const next = event.target.value.trim() || null;
        if (next !== value) onSave(next);
      }}
    />
  );
}

function Toggle({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-border"}`}
    >
      <span
        className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition-transform ${checked ? "translate-x-5.5" : "translate-x-0.5"}`}
      />
    </button>
  );
}

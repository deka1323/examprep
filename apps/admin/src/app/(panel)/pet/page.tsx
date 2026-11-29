"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { PaperPicker, usePaper } from "@/components/paper-picker";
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

const KINDS = [
  ["RUN", "Run"],
  ["WALK", "Walk"],
  ["CYCLE", "Cycle"],
  ["LONG_JUMP", "Long jump"],
  ["HIGH_JUMP", "High jump"],
  ["PULL_UPS", "Pull-ups"],
  ["PUSH_UPS", "Push-ups"],
  ["SIT_UPS", "Sit-ups"],
  ["SQUATS", "Squats"],
  ["SKIPPING", "Skipping"],
  ["PLANK", "Plank"],
] as const;
type Kind = (typeof KINDS)[number][0];
const TIMED = new Set<Kind>(["RUN", "WALK", "CYCLE"]);
const kindName = (kind: string) => KINDS.find(([k]) => k === kind)?.[1] ?? kind;
const unitHint = (kind: Kind) =>
  kind === "LONG_JUMP" || kind === "HIGH_JUMP"
    ? "centimetres"
    : kind === "PLANK"
      ? "seconds"
      : "repetitions";

interface Standard {
  id: string;
  kind: Kind;
  gender: "MALE" | "FEMALE" | "OTHER" | null;
  distanceM: number | null;
  maxSeconds: number | null;
  minValue: number | null;
  notesEn: string | null;
  notesAs: string | null;
  sourceUrl: string | null;
  sortOrder: number;
  isActive: boolean;
}

interface PaperStandards {
  id: string;
  nameEn: string;
  exam: { nameEn: string };
  petStandards: Standard[];
}

const mmss = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** "6:30" or "390" → seconds. */
function parseTime(text: string): number | null {
  const parts = text.trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 1) return parts[0]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  return null;
}

function describe(s: Standard) {
  if (s.distanceM !== null && s.maxSeconds !== null)
    return `${s.distanceM} m within ${mmss(s.maxSeconds)}`;
  const unit = unitHint(s.kind);
  if (unit === "centimetres") return `at least ${((s.minValue ?? 0) / 100).toFixed(2)} m`;
  if (unit === "seconds") return `at least ${mmss(s.minValue ?? 0)}`;
  return `at least ${s.minValue} reps`;
}

/**
 * Physical test (PET) standards per exam paper, copied from the official notification. The app
 * compares each student's best efforts with these and shows how ready they are.
 */
export default function PetPage() {
  const queryClient = useQueryClient();
  const [paperId, setPaperId] = usePaper();
  const [kind, setKind] = useState<Kind>("RUN");
  const [error, setError] = useState<unknown>(null);
  const standards = useQuery({
    queryKey: ["pet", paperId],
    queryFn: () => api<PaperStandards>(`/papers/${paperId}/pet-standards`),
    enabled: Boolean(paperId),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["pet", paperId] });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/pet-standards/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const toggle = useMutation({
    mutationFn: (s: Standard) =>
      api(`/pet-standards/${s.id}`, {
        method: "PUT",
        body: {
          kind: s.kind,
          gender: s.gender,
          distanceM: s.distanceM,
          maxSeconds: s.maxSeconds,
          minValue: s.minValue,
          notesEn: s.notesEn,
          notesAs: s.notesAs,
          sourceUrl: s.sourceUrl,
          sortOrder: s.sortOrder,
          isActive: !s.isActive,
        },
      }),
    onSuccess: refresh,
  });

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const element = event.currentTarget;
    const form = new FormData(element);
    const text = (name: string) => String(form.get(name) ?? "").trim() || null;
    const timed = TIMED.has(kind);
    let minValue: number | null = null;
    if (!timed) {
      const raw = text("minValue");
      minValue =
        raw === null
          ? null
          : unitHint(kind) === "seconds"
            ? parseTime(raw)
            : unitHint(kind) === "centimetres"
              ? Math.round(Number(raw) * 100)
              : Number(raw);
    }
    try {
      await api(`/papers/${paperId}/pet-standards`, {
        method: "POST",
        body: {
          kind,
          gender: text("gender"),
          distanceM: timed ? Number(text("distanceM")) || null : null,
          maxSeconds: timed ? parseTime(text("maxTime") ?? "") : null,
          minValue,
          notesEn: text("notesEn"),
          notesAs: text("notesAs"),
          sourceUrl: text("sourceUrl"),
          sortOrder: (standards.data?.petStandards.length ?? 0) + 1,
        },
      });
      element.reset();
      await refresh();
    } catch (failure) {
      setError(failure);
    }
  }

  return (
    <div>
      <PageHeader
        title="Physical test standards"
        description="Copy each event of the physical test from the official notification. Students see their best effort against it as PET readiness. Gender-specific rows apply once a student says which applies to them."
      />
      <PaperPicker value={paperId} onChange={setPaperId} className="mb-6 block max-w-md" />

      {paperId ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card className="p-4">
            {standards.isError ? <ErrorNote error={standards.error} /> : null}
            {standards.data && standards.data.petStandards.length === 0 ? (
              <EmptyState title="No physical test for this paper yet">
                Add each event below. Papers without standards show no readiness card.
              </EmptyState>
            ) : null}
            <ul className="divide-y divide-border">
              {standards.data?.petStandards.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="w-28 font-semibold">{kindName(s.kind)}</span>
                  <span className="flex-1">{describe(s)}</span>
                  {s.gender ? <Badge>{s.gender.toLowerCase()}</Badge> : <Badge>everyone</Badge>}
                  {s.isActive ? null : <Badge tone="warn">hidden</Badge>}
                  {s.sourceUrl ? (
                    <a
                      href={s.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-accent"
                    >
                      source
                    </a>
                  ) : null}
                  <Button variant="ghost" onClick={() => toggle.mutate(s)}>
                    {s.isActive ? "Hide" : "Show"}
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      if (confirm(`Delete the ${kindName(s.kind)} standard?`)) remove.mutate(s.id);
                    }}
                  >
                    Delete
                  </Button>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-4">
            <form onSubmit={add} className="flex flex-col gap-3">
              <h2 className="font-semibold">Add an event</h2>
              <label>
                <Label>Event</Label>
                <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  {KINDS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <Label>Applies to</Label>
                <Select name="gender" defaultValue="">
                  <option value="">Everyone</option>
                  <option value="MALE">Men</option>
                  <option value="FEMALE">Women</option>
                  <option value="OTHER">Other</option>
                </Select>
              </label>
              {TIMED.has(kind) ? (
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    <Label>Distance (m)</Label>
                    <Input name="distanceM" inputMode="numeric" required placeholder="1600" />
                  </label>
                  <label>
                    <Label hint="m:ss">Time limit</Label>
                    <Input name="maxTime" required placeholder="6:30" />
                  </label>
                </div>
              ) : (
                <label>
                  <Label
                    hint={
                      unitHint(kind) === "centimetres"
                        ? "metres, e.g. 3.65"
                        : unitHint(kind) === "seconds"
                          ? "m:ss"
                          : "repetitions"
                    }
                  >
                    Minimum
                  </Label>
                  <Input name="minValue" required />
                </label>
              )}
              <label>
                <Label>Notes (English)</Label>
                <Input name="notesEn" placeholder="e.g. 3 attempts allowed" />
              </label>
              <label>
                <Label>Notes (Assamese)</Label>
                <Input name="notesAs" />
              </label>
              <label>
                <Label>Notification link</Label>
                <Input name="sourceUrl" type="url" placeholder="https://…" />
              </label>
              {error ? <ErrorNote error={error} /> : null}
              <Button type="submit" variant="primary">
                Add
              </Button>
            </form>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

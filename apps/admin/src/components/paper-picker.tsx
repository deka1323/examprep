"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "@/lib/api";
import type { Exam } from "@/lib/types";

import { Label, Select } from "./ui";

const STORAGE_KEY = "examprep.admin.paper";

/** The exam paper a page works on, remembered across pages for this browser tab. */
export function usePaper() {
  // Pages render only in the browser (the shell waits for the session first), so reading
  // sessionStorage while initialising is safe.
  const [paperId, setPaperId] = useState(() =>
    typeof window === "undefined" ? "" : (sessionStorage.getItem(STORAGE_KEY) ?? ""),
  );
  return [
    paperId,
    (id: string) => {
      sessionStorage.setItem(STORAGE_KEY, id);
      setPaperId(id);
    },
  ] as const;
}

export function paperLabel(exam: Pick<Exam, "nameEn">, paper: { code: string; nameEn: string }) {
  return paper.code === "WRITTEN" ? exam.nameEn : `${exam.nameEn} — ${paper.nameEn}`;
}

export function PaperPicker({
  value,
  onChange,
  name,
  className,
  required = true,
  emptyLabel = "Choose a paper…",
}: {
  value?: string;
  onChange?: (id: string) => void;
  name?: string;
  className?: string;
  /** When false, the empty choice is a real answer (e.g. "any paper"). */
  required?: boolean;
  emptyLabel?: string;
}) {
  const exams = useQuery({ queryKey: ["exams"], queryFn: () => api<Exam[]>("/exams") });
  return (
    <label className={className}>
      <Label>Exam paper</Label>
      <Select
        name={name}
        value={value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        required={required}
      >
        <option value="">{emptyLabel}</option>
        {exams.data?.map((exam) => (
          <optgroup key={exam.id} label={exam.nameEn}>
            {exam.papers.map((paper) => (
              <option key={paper.id} value={paper.id}>
                {paperLabel(exam, paper)}
                {exam.isActive && paper.isActive ? "" : " (inactive)"}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </label>
  );
}

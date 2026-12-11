"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { api } from "@/lib/api";

import { Button } from "./ui";

export interface OfferOption {
  id: string;
  playOfferId: string;
  labelEn: string;
  pricePaise: number | null;
  isActive: boolean;
  plan: { nameEn: string; displayPricePaise: number };
}

/** Copies a value and shows a tick for a moment. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
    </Button>
  );
}

export function useOfferOptions() {
  return useQuery({ queryKey: ["offers"], queryFn: () => api<OfferOption[]>("/offers") });
}

export function offerOptionLabel(o: OfferOption) {
  const price =
    o.pricePaise !== null
      ? ` · ₹${o.pricePaise / 100} (was ₹${o.plan.displayPricePaise / 100})`
      : "";
  return `${o.plan.nameEn}: ${o.labelEn}${price}${o.isActive ? "" : " · off"}`;
}

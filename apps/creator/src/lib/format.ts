export const rupees = (paise: number) =>
  `${paise < 0 ? "−" : ""}₹${(Math.abs(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const date = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : "—";

export type EarningStatus = "PENDING" | "PAYABLE" | "SETTLED" | "REVERSED";

export const EARNING: Record<
  EarningStatus,
  { label: string; tone: "neutral" | "warn" | "good" | "bad" }
> = {
  PENDING: { label: "On hold", tone: "neutral" },
  PAYABLE: { label: "Due", tone: "warn" },
  SETTLED: { label: "Paid", tone: "good" },
  REVERSED: { label: "Cancelled", tone: "bad" },
};

export const METHOD: Record<string, string> = {
  LINK: "Your link",
  CODE: "Your code",
  ADMIN: "Confirmed by us",
  SELF_REPORT: "Named you",
  CLICK_MATCH: "Tapped your link",
};

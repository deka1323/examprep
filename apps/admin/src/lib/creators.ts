/** Shared shapes and labels for the creator pages. */

export type CreatorStatus = "INVITED" | "ACTIVE" | "PAUSED" | "ENDED";
export type Method = "LINK" | "CODE" | "ADMIN" | "SELF_REPORT" | "CLICK_MATCH";
export type EarningStatus = "PENDING" | "PAYABLE" | "SETTLED" | "REVERSED";

export interface CreatorTotals {
  students: number;
  confirmed: number;
  selfReported: number;
  clickMatched: number;
  pro: number;
  newStudents: number;
  newPro: number;
  qualifiedSignups: number;
  proEarnings: number;
  settledStudents: number;
  pendingPaise: number;
  payablePaise: number;
  settledPaise: number;
  reversedPaise: number;
}

export interface Creator {
  id: string;
  name: string;
  code: string;
  status: CreatorStatus;
  channelUrl: string | null;
  links: Array<{ kind: string; url: string }> | null;
  isListed: boolean;
  offerId: string | null;
  offer: { id: string; labelEn: string; pricePaise: number | null; playOfferId: string } | null;
  signupRatePaise: number;
  proRatePaise: number;
  notes: string | null;
  userId: string | null;
  legalName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  pan: string | null;
  termsVersion: string | null;
  termsAcceptedAt: string | null;
  termsAcceptedIp: string | null;
  termsSignature: string | null;
  onboardedAt: string | null;
  inviteExpiresAt: string | null;
  inviteOpen: boolean;
  link: string;
  createdAt: string;
}

export const rupees = (paise: number) =>
  `${paise < 0 ? "−" : ""}₹${(Math.abs(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const STATUS_TONE: Record<CreatorStatus, "good" | "warn" | "neutral" | "accent"> = {
  INVITED: "warn",
  ACTIVE: "good",
  PAUSED: "neutral",
  ENDED: "neutral",
};

export const METHOD_LABEL: Record<Method, string> = {
  LINK: "Link",
  CODE: "Code",
  ADMIN: "Staff",
  SELF_REPORT: "Said so",
  CLICK_MATCH: "Link tap (probable)",
};

export const EARNING_TONE: Record<EarningStatus, "good" | "warn" | "neutral" | "bad" | "accent"> = {
  PENDING: "neutral",
  PAYABLE: "warn",
  SETTLED: "good",
  REVERSED: "bad",
};

export const EARNING_LABEL: Record<EarningStatus, string> = {
  PENDING: "on hold",
  PAYABLE: "to pay",
  SETTLED: "paid",
  REVERSED: "cancelled",
};

export const thisMonth = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);

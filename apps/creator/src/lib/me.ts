"use client";

import { createContext, useContext } from "react";

export interface Me {
  id: string;
  name: string;
  code: string;
  status: "ACTIVE" | "PAUSED" | "ENDED";
  channelUrl: string | null;
  links: Array<{ kind: string; url: string }> | null;
  legalName: string;
  email: string;
  phone: string;
  address: string;
  pan: string | null;
  signupRatePaise: number;
  proRatePaise: number;
  termsVersion: string | null;
  termsAcceptedAt: string | null;
  termsCurrent: boolean;
  onboardedAt: string;
  link: string;
  price: { studentPaise: number | null; regularPaise: number } | null;
  bankAccounts: Array<{
    id: string;
    status: "ACTIVE" | "PENDING" | "REJECTED";
    holderName: string;
    account: string | null;
    ifsc: string | null;
    bankName: string | null;
    upiId: string | null;
    requestedAt: string;
    reviewNote: string | null;
  }>;
}

export const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext)!;

"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { EmailSignIn } from "@/components/email-sign-in";
import { Terms, type TermsDoc } from "@/components/terms";
import { Button, Card, ErrorNote, Input, Label, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { rupees } from "@/lib/format";

interface Invite {
  creator: { name: string; code: string; email: string | null; phone: string | null };
  expiresAt: string;
  rates: {
    signupPaise: number;
    proPaise: number;
    studentPricePaise: number | null;
    regularPricePaise: number | null;
  };
  rules: { signupQualifyDays: number; proHoldDays: number; minPayoutPaise: number };
  terms: TermsDoc;
}

const LINK_KINDS = ["youtube", "instagram", "facebook", "telegram", "whatsapp", "website"] as const;

/** The onboarding link staff send a creator: sign in, fill in details and payout, accept terms. */
export default function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const session = authClient.useSession();
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api<Invite>(`/invite/${token}`),
    retry: false,
  });
  const [payTo, setPayTo] = useState<"bank" | "upi">("bank");
  const accept = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/invite/${token}/accept`, { method: "POST", body }),
    onSuccess: () => router.replace("/"),
  });

  if (invite.isLoading || session.isPending)
    return <p className="p-8 text-center text-text-muted">Loading…</p>;
  if (!invite.data)
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-bold">This link doesn&apos;t work</h1>
        <p className="mt-2 text-text-muted">
          It may have been used already or expired (links work for 7 days). Ask us for a new one, or{" "}
          <a href="/sign-in" className="text-accent">
            sign in
          </a>{" "}
          if you have finished joining.
        </p>
      </main>
    );
  const { creator, rates, rules, terms } = invite.data;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const v = (key: string) => String(form.get(key) ?? "").trim();
    const digits = v("phone").replace(/\D/g, "").slice(-10);
    accept.mutate({
      legalName: v("legalName"),
      phone: `+91${digits}`,
      address: v("address"),
      pan: v("pan") || null,
      channelUrl: v("channelUrl") || null,
      links: LINK_KINDS.filter((k) => v(`link-${k}`)).map((k) => ({
        kind: k,
        url: v(`link-${k}`),
      })),
      payout: {
        holderName: v("holderName"),
        accountNumber: payTo === "bank" ? v("accountNumber") : null,
        ifsc: payTo === "bank" ? v("ifsc") : null,
        bankName: payTo === "bank" ? v("bankName") || null : null,
        upiId: v("upiId") || null,
      },
      termsVersion: terms.version,
      acceptTerms: form.get("acceptTerms") === "on",
      signature: v("signature"),
    });
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <p className="text-sm font-semibold text-accent uppercase">Creator partner</p>
      <h1 className="text-2xl font-bold tracking-tight">Welcome, {creator.name}</h1>
      <p className="mt-1 text-text-muted">
        Finish joining to activate your code <strong className="font-mono">{creator.code}</strong>.
      </p>
      <Card className="mt-5 grid gap-2 p-5 text-sm sm:grid-cols-3">
        <div>
          <p className="text-xs font-semibold text-text-muted uppercase">Per signup</p>
          <p className="text-xl font-bold">{rupees(rates.signupPaise)}</p>
          <p className="text-xs text-text-muted">
            when they practise within {rules.signupQualifyDays} days
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-text-muted uppercase">Per Pro purchase</p>
          <p className="text-xl font-bold">{rupees(rates.proPaise)}</p>
          <p className="text-xs text-text-muted">due after {rules.proHoldDays} days</p>
        </div>
        <div>
          <p className="text-xs font-semibold text-text-muted uppercase">Your students pay</p>
          <p className="text-xl font-bold">
            {rates.studentPricePaise !== null ? rupees(rates.studentPricePaise) : "Regular price"}
          </p>
          {rates.regularPricePaise !== null ? (
            <p className="text-xs text-text-muted">instead of {rupees(rates.regularPricePaise)}</p>
          ) : null}
        </div>
      </Card>

      {!session.data ? (
        <Card className="mt-5 p-5">
          <h2 className="mb-1 font-semibold">1. Sign in with your email</h2>
          <p className="mb-3 text-sm text-text-muted">
            You will use this email to sign in to the creator portal.
          </p>
          <EmailSignIn defaultEmail={creator.email} onSignedIn={() => void session.refetch()} />
        </Card>
      ) : (
        <form onSubmit={submit} className="mt-5 grid gap-5">
          <p className="text-sm text-text-muted">
            Signed in as <strong className="text-text">{session.data.user.email}</strong>.{" "}
            <button
              type="button"
              className="text-accent"
              onClick={() => void authClient.signOut().then(() => session.refetch())}
            >
              Not you?
            </button>
          </p>
          <Card className="grid gap-3 p-5 sm:grid-cols-2">
            <h2 className="font-semibold sm:col-span-2">Your details</h2>
            <label className="sm:col-span-2">
              <Label hint="as on your PAN or bank account">Full legal name</Label>
              <Input name="legalName" required minLength={3} autoComplete="name" />
            </label>
            <label>
              <Label hint="10 digits">Mobile</Label>
              <Input
                name="phone"
                required
                inputMode="tel"
                pattern="(\+?91)?[ \-]?[6-9]\d{4}[ \-]?\d{5}"
                defaultValue={creator.phone?.replace(/^\+91/, "") ?? ""}
                autoComplete="tel-national"
              />
            </label>
            <label>
              <Label hint="for tax (TDS)">PAN</Label>
              <Input name="pan" pattern="[A-Za-z]{5}\d{4}[A-Za-z]" className="uppercase" />
            </label>
            <label className="sm:col-span-2">
              <Label>Address</Label>
              <Textarea
                name="address"
                required
                minLength={10}
                rows={2}
                autoComplete="street-address"
              />
            </label>
            <label className="sm:col-span-2">
              <Label>Main channel</Label>
              <Input name="channelUrl" type="url" placeholder="https://youtube.com/@yourchannel" />
            </label>
            {LINK_KINDS.filter((k) => k !== "youtube").map((k) => (
              <label key={k}>
                <Label hint="optional">{k[0]!.toUpperCase() + k.slice(1)}</Label>
                <Input name={`link-${k}`} type="url" />
              </label>
            ))}
          </Card>

          <Card className="grid gap-3 p-5 sm:grid-cols-2">
            <h2 className="font-semibold sm:col-span-2">Where we pay you</h2>
            <div className="flex gap-4 text-sm sm:col-span-2" role="radiogroup">
              <label className="flex items-center gap-2">
                <input type="radio" checked={payTo === "bank"} onChange={() => setPayTo("bank")} />
                Bank account
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={payTo === "upi"} onChange={() => setPayTo("upi")} />
                UPI only
              </label>
            </div>
            <label className="sm:col-span-2">
              <Label>Account holder name</Label>
              <Input name="holderName" required minLength={2} />
            </label>
            {payTo === "bank" ? (
              <>
                <label>
                  <Label>Account number</Label>
                  <Input name="accountNumber" required inputMode="numeric" pattern="[\d ]{9,22}" />
                </label>
                <label>
                  <Label>IFSC</Label>
                  <Input
                    name="ifsc"
                    required
                    pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}"
                    className="uppercase"
                    placeholder="SBIN0001234"
                  />
                </label>
                <label>
                  <Label hint="optional">Bank</Label>
                  <Input name="bankName" />
                </label>
              </>
            ) : null}
            <label>
              <Label hint={payTo === "bank" ? "optional" : undefined}>UPI id</Label>
              <Input name="upiId" required={payTo === "upi"} placeholder="name@okbank" />
            </label>
            <p className="text-xs text-text-muted sm:col-span-2">
              Stored encrypted. Payments go out monthly once you have at least{" "}
              {rupees(rules.minPayoutPaise)} due.
            </p>
          </Card>

          <Card className="p-5">
            <h2 className="mb-2 font-semibold">{terms.title}</h2>
            <div className="max-h-80 overflow-y-auto rounded-lg border border-border bg-surface-muted/40 p-4">
              <Terms terms={terms} />
            </div>
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input type="checkbox" name="acceptTerms" required className="mt-1" />I have read and
              agree to the {terms.title} (version {terms.version}).
            </label>
            <label className="mt-3 block">
              <Label hint="type your full legal name as your signature">Signature</Label>
              <Input name="signature" required minLength={3} className="font-serif italic" />
            </label>
          </Card>

          {accept.error ? <ErrorNote error={accept.error} /> : null}
          <Button type="submit" variant="primary" disabled={accept.isPending} className="h-11">
            Finish joining
          </Button>
        </form>
      )}
    </main>
  );
}

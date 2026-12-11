"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { Badge, Button, Card, ErrorNote, Input, Label, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useMe } from "@/lib/me";

/** The creator's details, and asking to change where they are paid. */
export default function ProfilePage() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [changing, setChanging] = useState(false);
  const [payTo, setPayTo] = useState<"bank" | "upi">("bank");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["me"] });
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/me", { method: "PATCH", body }),
    onSuccess: async () => {
      await refresh();
      setSaved(true);
    },
  });
  const bank = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/bank-accounts", { method: "POST", body }),
    onSuccess: async () => {
      await refresh();
      setChanging(false);
    },
  });

  function saveContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const v = (key: string) => String(form.get(key) ?? "").trim();
    setSaved(false);
    patch.mutate({
      phone: `+91${v("phone").replace(/\D/g, "").slice(-10)}`,
      address: v("address"),
      channelUrl: v("channelUrl") || null,
    });
  }
  function requestBank(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const v = (key: string) => String(form.get(key) ?? "").trim();
    bank.mutate({
      holderName: v("holderName"),
      accountNumber: payTo === "bank" ? v("accountNumber") : null,
      ifsc: payTo === "bank" ? v("ifsc") : null,
      bankName: payTo === "bank" ? v("bankName") || null : null,
      upiId: v("upiId") || null,
    });
  }

  return (
    <>
      <h1 className="mb-4 text-2xl font-bold tracking-tight">Profile</h1>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">Your details</h2>
          <dl className="mb-4 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs font-semibold text-text-muted uppercase">Legal name</dt>
              <dd>{me.legalName}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-text-muted uppercase">Sign-in email</dt>
              <dd className="break-all">{me.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-text-muted uppercase">PAN</dt>
              <dd>{me.pan ?? "not given"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-text-muted uppercase">Terms</dt>
              <dd>
                v{me.termsVersion} · {date(me.termsAcceptedAt)}
              </dd>
            </div>
          </dl>
          <form onSubmit={saveContact} className="grid gap-3">
            <label>
              <Label hint="10 digits">Mobile</Label>
              <Input
                name="phone"
                required
                inputMode="tel"
                defaultValue={me.phone.replace(/^\+91/, "")}
              />
            </label>
            <label>
              <Label>Address</Label>
              <Textarea name="address" required minLength={10} rows={2} defaultValue={me.address} />
            </label>
            <label>
              <Label>Main channel</Label>
              <Input name="channelUrl" type="url" defaultValue={me.channelUrl ?? ""} />
            </label>
            <ErrorNote error={patch.error} />
            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" disabled={patch.isPending}>
                Save
              </Button>
              {saved ? <span className="text-sm text-correct">Saved</span> : null}
            </div>
            <p className="text-xs text-text-muted">
              To change your legal name, PAN or sign-in email, write to us.
            </p>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 font-semibold">Where we pay you</h2>
          <div className="grid gap-2">
            {me.bankAccounts.map((b) => (
              <div key={b.id} className="rounded-lg border border-border px-3 py-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="flex-1 font-medium">{b.holderName}</span>
                  <Badge
                    tone={b.status === "ACTIVE" ? "good" : b.status === "PENDING" ? "warn" : "bad"}
                  >
                    {b.status === "ACTIVE"
                      ? "In use"
                      : b.status === "PENDING"
                        ? "Being checked"
                        : "Not approved"}
                  </Badge>
                </div>
                <p className="text-text-muted">
                  {[b.bankName, b.ifsc, b.account, b.upiId].filter(Boolean).join(" · ")}
                </p>
                {b.reviewNote ? <p className="text-xs text-text-muted">{b.reviewNote}</p> : null}
              </div>
            ))}
          </div>
          {changing ? (
            <form onSubmit={requestBank} className="mt-4 grid gap-3">
              <div className="flex gap-4 text-sm" role="radiogroup">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={payTo === "bank"}
                    onChange={() => setPayTo("bank")}
                  />
                  Bank account
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={payTo === "upi"} onChange={() => setPayTo("upi")} />
                  UPI only
                </label>
              </div>
              <label>
                <Label>Account holder name</Label>
                <Input name="holderName" required minLength={2} />
              </label>
              {payTo === "bank" ? (
                <>
                  <label>
                    <Label>Account number</Label>
                    <Input
                      name="accountNumber"
                      required
                      inputMode="numeric"
                      pattern="[\d ]{9,22}"
                    />
                  </label>
                  <label>
                    <Label>IFSC</Label>
                    <Input
                      name="ifsc"
                      required
                      pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}"
                      className="uppercase"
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
                <Input name="upiId" required={payTo === "upi"} />
              </label>
              <ErrorNote error={bank.error} />
              <div className="flex gap-2">
                <Button type="submit" variant="primary" disabled={bank.isPending}>
                  Ask to change
                </Button>
                <Button onClick={() => setChanging(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <Button className="mt-4" onClick={() => setChanging(true)}>
              Change payout account
            </Button>
          )}
          <p className="mt-3 text-xs text-text-muted">
            For your safety we confirm every change with you before paying to a new account. Until
            then we keep paying to the one in use.
          </p>
        </Card>
      </div>
    </>
  );
}

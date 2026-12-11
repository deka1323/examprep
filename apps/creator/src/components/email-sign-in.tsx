"use client";

import { useState, type FormEvent } from "react";

import { authClient } from "@/lib/auth-client";

import { Button, ErrorNote, Input, Label } from "./ui";

/** Sign in (or sign up) with a 6-digit code sent to the email address. */
export function EmailSignIn({
  defaultEmail,
  onSignedIn,
}: {
  defaultEmail?: string | null;
  onSignedIn: () => void;
}) {
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await authClient.emailOtp.sendVerificationOtp({
      email: email.trim().toLowerCase(),
      type: "sign-in",
    });
    setBusy(false);
    if (result.error) setError(result.error.message ?? "Couldn't send the code. Try again.");
    else setSent(true);
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const otp = String(new FormData(event.currentTarget).get("otp") ?? "").trim();
    setBusy(true);
    setError(null);
    const result = await authClient.signIn.emailOtp({ email: email.trim().toLowerCase(), otp });
    setBusy(false);
    if (result.error) setError("That code is wrong or has expired.");
    else onSignedIn();
  }

  return sent ? (
    <form onSubmit={verify} className="grid gap-3">
      <p className="text-sm text-text-muted">
        We sent a 6-digit code to <strong className="text-text">{email}</strong>. It works for 10
        minutes.
      </p>
      <label>
        <Label>Code</Label>
        <Input
          name="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          className="font-mono tracking-[0.4em]"
        />
      </label>
      {error ? <ErrorNote error={error} /> : null}
      <Button type="submit" variant="primary" disabled={busy}>
        Sign in
      </Button>
      <Button variant="ghost" onClick={() => setSent(false)}>
        Use a different email
      </Button>
    </form>
  ) : (
    <form onSubmit={send} className="grid gap-3">
      <label>
        <Label>Email</Label>
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
          autoFocus
        />
      </label>
      {error ? <ErrorNote error={error} /> : null}
      <Button type="submit" variant="primary" disabled={busy}>
        Send me a code
      </Button>
    </form>
  );
}

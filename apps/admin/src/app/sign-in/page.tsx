"use client";

import { BookOpenCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";

import { Button, Card, ErrorNote, Input, Label } from "@/components/ui";
import { authClient } from "@/lib/auth-client";

function SignInForm() {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);

  // Only same-site paths: never redirect to another origin from a query string.
  const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      if (needsCode) {
        const result = await authClient.twoFactor.verifyTotp({
          code: String(form.get("code") ?? ""),
        });
        if (result.error) throw new Error(result.error.message ?? "That code didn’t work.");
      } else {
        const result = await authClient.signIn.email({
          email: String(form.get("email") ?? ""),
          password: String(form.get("password") ?? ""),
        });
        if (result.error) throw new Error(result.error.message ?? "Sign-in failed.");
        if (result.data && "twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
          setNeedsCode(true);
          return;
        }
      }
      router.replace(destination);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sign-in failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="w-full max-w-sm p-6">
      <div className="mb-6 flex items-center gap-2">
        <BookOpenCheck className="text-accent" size={24} aria-hidden />
        <h1 className="text-xl font-bold tracking-tight">Examprep admin</h1>
      </div>
      <form onSubmit={submit} className="space-y-4">
        {needsCode ? (
          <label className="block">
            <Label>Authenticator code</Label>
            <Input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              required
              autoFocus
            />
          </label>
        ) : (
          <>
            <label className="block">
              <Label>Email</Label>
              <Input name="email" type="email" autoComplete="username" required autoFocus />
            </label>
            <label className="block">
              <Label>Password</Label>
              <Input name="password" type="password" autoComplete="current-password" required />
            </label>
          </>
        )}
        <ErrorNote error={error} />
        <Button type="submit" variant="primary" className="w-full" disabled={pending}>
          {pending ? "Signing in…" : needsCode ? "Verify" : "Sign in"}
        </Button>
      </form>
    </Card>
  );
}

export default function SignInPage() {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Suspense>
        <SignInForm />
      </Suspense>
    </main>
  );
}

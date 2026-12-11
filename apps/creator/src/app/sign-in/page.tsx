"use client";

import { useRouter } from "next/navigation";

import { EmailSignIn } from "@/components/email-sign-in";
import { Card } from "@/components/ui";

export default function SignInPage() {
  const router = useRouter();
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center px-4">
      <h1 className="mb-1 text-2xl font-bold tracking-tight">Creator portal</h1>
      <p className="mb-5 text-text-muted">
        Sign in with the email you used when you joined. New creator? Open the link we sent you.
      </p>
      <Card className="p-5">
        <EmailSignIn onSignedIn={() => router.replace("/")} />
      </Card>
    </main>
  );
}

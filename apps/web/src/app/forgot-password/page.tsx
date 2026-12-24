"use client";

import { AlertCircle, CheckCircle2, Mail } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password&type=recovery`,
      });
      if (resetError) {
        setError(resetError.message);
        return;
      }
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reset link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-65px)] max-w-md items-center px-4 py-10">
      <Card className="w-full border-slate-200 bg-white shadow-aero-md">
        <CardHeader className="space-y-1.5">
          <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B1426] text-[#38BDF8]">
            <Mail className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="font-display text-xl font-extrabold text-[#0B1426]">
            Reset your password
          </CardTitle>
          <CardDescription className="text-[#64748B]">
            Enter your account email and we will send a secure password recovery link.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {sent ? (
            <div className="space-y-2 rounded-xl border border-emerald-200 bg-[#ECFDF5] p-4 text-xs text-[#15803D]">
              <p className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                Recovery email requested
              </p>
              <p className="text-emerald-900">
                If an account exists for <strong>{email}</strong>, a password reset link has been
                sent. Open it in this browser to choose a new password.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label htmlFor="reset-email" className="text-xs font-semibold text-[#0B1426]">
                  Email Address
                </label>
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" variant="teal" size="lg" className="w-full" disabled={busy}>
                {busy ? "Sending..." : "Send Reset Link"}
              </Button>
            </form>
          )}

          <p className="text-center text-xs text-[#64748B]">
            <Link href="/sign-in" className="font-semibold text-[#00897B] hover:underline">
              Back to Sign In
            </Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}

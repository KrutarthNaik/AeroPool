"use client";

import { AlertCircle, ArrowRight, CheckCircle2, Chrome } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { resetClientAuthState } from "@/lib/auth-session-cleanup";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function SignUpForm({
  postAuthUrl,
  safeNext,
}: {
  postAuthUrl: string;
  safeNext: string;
}) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);

  async function handleSignUp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setConfirmationSent(false);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const callbackUrl = safeNext
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
        : `${window.location.origin}/auth/callback`;
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: callbackUrl,
          data: { full_name: fullName.trim() },
        },
      });
      if (signUpError) {
        setError(signUpError.message);
        return;
      }
      if (data.session) {
        resetClientAuthState();
        window.location.assign(postAuthUrl);
        return;
      }
      setConfirmationSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create account right now.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignUp() {
    if (oauthBusy || busy) return;
    setError(null);
    setOauthBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const callbackUrl = safeNext
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
        : `${window.location.origin}/auth/callback`;
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl,
          queryParams: { prompt: "select_account" },
        },
      });
      if (oauthError) {
        setError(oauthError.message);
        setOauthBusy(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start Google Sign-In.");
      setOauthBusy(false);
    }
  }

  return (
    <Card className="w-full max-w-md border-slate-200 bg-white shadow-aero-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="font-display text-2xl font-extrabold text-[#0B1426]">
          Create your account
        </CardTitle>
        <CardDescription className="text-[#64748B]">
          Register as a verified Passenger or Partner Driver. Admin accounts are provisioned separately.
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

        {confirmationSent ? (
          <div className="space-y-3 rounded-xl border border-emerald-200 bg-[#ECFDF5] p-4 text-xs text-[#15803D]">
            <p className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Verification email sent
            </p>
            <p className="leading-relaxed text-emerald-900">
              Check <strong>{email}</strong> for a confirmation link from AeroPool. Once confirmed,
              you will be directed to complete your Passenger or Partner Driver onboarding.
            </p>
            <Link
              href="/sign-in"
              className="inline-flex font-semibold text-[#0B1426] underline"
            >
              Return to Sign In
            </Link>
          </div>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full border-slate-300 bg-white text-[#0B1426] hover:bg-slate-50"
              disabled={oauthBusy || busy}
              onClick={() => void handleGoogleSignUp()}
            >
              <Chrome className="mr-2 h-4 w-4 text-[#0B1426]" aria-hidden="true" />
              {oauthBusy ? "Redirecting to Google..." : "Continue with Google"}
            </Button>

            <div className="relative flex items-center py-1">
              <span className="w-full border-t border-slate-200" />
              <span className="shrink-0 px-3 text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                or email
              </span>
              <span className="w-full border-t border-slate-200" />
            </div>

            <form onSubmit={handleSignUp} className="space-y-3.5">
              <div className="space-y-1">
                <label htmlFor="signup-name" className="text-xs font-semibold text-[#0B1426]">
                  Full Name
                </label>
                <Input
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  placeholder="Asha Mehta"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="signup-email" className="text-xs font-semibold text-[#0B1426]">
                  Email Address
                </label>
                <Input
                  id="signup-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="signup-password" className="text-xs font-semibold text-[#0B1426]">
                  Password (min 8 characters)
                </label>
                <Input
                  id="signup-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  placeholder="Create a strong password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <Button
                type="submit"
                variant="teal"
                size="lg"
                className="w-full"
                disabled={busy || oauthBusy}
              >
                {busy ? "Creating account..." : "Create Account"}
                <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </>
        )}

        <p className="text-center text-xs text-[#64748B]">
          Already have an account?{" "}
          <Link
            href={safeNext ? `/sign-in?next=${encodeURIComponent(safeNext)}` : "/sign-in"}
            className="font-semibold text-[#0F766E] hover:underline"
          >
            Sign in
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

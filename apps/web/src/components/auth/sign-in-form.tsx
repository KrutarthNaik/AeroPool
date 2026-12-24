"use client";

import { AlertCircle, ArrowRight, Chrome } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { resetClientAuthState } from "@/lib/auth-session-cleanup";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function SignInForm({
  postAuthUrl,
  safeNext,
  initialError,
}: {
  postAuthUrl: string;
  safeNext: string;
  initialError?: string;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);

  async function handlePasswordSignIn(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) {
        setError(signInError.message);
        return;
      }
      resetClientAuthState();
      // Hard navigation guarantees SSR routes receive the newly written Supabase auth cookies.
      window.location.assign(postAuthUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in right now.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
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
          Sign in to AeroPool
        </CardTitle>
        <CardDescription className="text-[#64748B]">
          Access your Passenger, Partner Driver, or Administrator portal.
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

        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full border-slate-300 bg-white text-[#0B1426] hover:bg-slate-50"
          disabled={oauthBusy || busy}
          onClick={() => void handleGoogleSignIn()}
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

        <form onSubmit={handlePasswordSignIn} className="space-y-3.5">
          <div className="space-y-1">
            <label htmlFor="signin-email" className="text-xs font-semibold text-[#0B1426]">
              Email Address
            </label>
            <Input
              id="signin-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="signin-password" className="text-xs font-semibold text-[#0B1426]">
                Password
              </label>
              <Link
                href="/forgot-password"
                className="text-xs font-medium text-[#00897B] hover:text-[#00695C] hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <Input
              id="signin-password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <Button type="submit" variant="teal" size="lg" className="w-full" disabled={busy || oauthBusy}>
            {busy ? "Signing in..." : "Sign In"}
            <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
          </Button>
        </form>

        <p className="text-center text-xs text-[#64748B]">
          New to AeroPool?{" "}
          <Link
            href={safeNext ? `/sign-up?next=${encodeURIComponent(safeNext)}` : "/sign-up"}
            className="font-semibold text-[#00897B] hover:underline"
          >
            Create an account
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

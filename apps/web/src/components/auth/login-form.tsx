"use client";

import type { SessionResponseDto } from "@aeropool/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ApiClientError, apiFetch } from "@/lib/api-client";
import { webEnv } from "@/lib/env";
import { sendPhoneOtp, verifyPhoneOtp, type OtpChallengeHandle } from "@/lib/firebase";
import { getDashboardPathForRole } from "@/lib/route-guard";

const REASON_MESSAGES: Record<string, string> = {
  auth_required: "Please sign in to access your dashboard.",
  expired: "Your session expired. Sign in again to continue.",
  invalid: "Your session is invalid or was signed out.",
};

export function LoginForm({ reason }: { reason?: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState("+91");
  const [otp, setOtp] = useState("");
  const [challenge, setChallenge] = useState<OtpChallengeHandle | null>(null);
  const [error, setError] = useState<string | null>(
    reason ? REASON_MESSAGES[reason] ?? null : null,
  );
  const [loading, setLoading] = useState(false);

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const handle = await sendPhoneOtp(phone.trim(), "recaptcha-container");
      setChallenge(handle);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send OTP.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    setLoading(true);

    try {
      const idToken = await verifyPhoneOtp(challenge, otp.trim());
      const session = await apiFetch<SessionResponseDto>("/auth/session", {
        method: "POST",
        body: JSON.stringify({ idToken }),
      });

      if (session.needsRegistration) {
        sessionStorage.setItem(
          "aeropool_pending_registration",
          JSON.stringify({ idToken, phone: session.phone }),
        );
        router.push("/register");
        return;
      }

      if (session.user) {
        router.push(getDashboardPathForRole(session.user.role));
        router.refresh();
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 429) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Authentication failed.");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Sign In to AeroPool</CardTitle>
          <Badge variant="outline">{webEnv.appMode.toUpperCase()} AUTH</Badge>
        </div>
        <CardDescription>
          Verify your mobile number via Firebase Phone OTP.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {webEnv.appMode === "mock" && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <strong>Mock Auth Mode:</strong> No real SMS is sent. Use dev OTP{" "}
            <code className="font-mono font-semibold">123456</code>. Mock identities
            cannot be marked verified.
          </div>
        )}

        {error && (
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800">
            {error}
          </div>
        )}

        {!challenge ? (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="phone">
                Phone Number (E.164 format)
              </label>
              <Input
                id="phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919876543210"
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Sending OTP..." : "Send OTP"}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <p className="text-xs text-muted-foreground">
              OTP challenge ready for <strong className="text-foreground">{challenge.phone}</strong>
              {challenge.devOtpHint ? ` (dev code: ${challenge.devOtpHint})` : ""}.
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="otp">
                6-Digit OTP Code
              </label>
              <Input
                id="otp"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="123456"
                required
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1" disabled={loading}>
                {loading ? "Verifying..." : "Verify & Continue"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setChallenge(null);
                  setOtp("");
                }}
              >
                Change Phone
              </Button>
            </div>
          </form>
        )}

        <div id="recaptcha-container" />

        <p className="text-center text-xs text-muted-foreground">
          New to AeroPool?{" "}
          <Link href="/register" className="font-medium text-primary hover:underline">
            Register as Passenger or Driver
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

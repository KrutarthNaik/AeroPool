"use client";

import {
  IDENTITY_DOCUMENT_TYPES,
  type IdentityDocumentType,
  type RelinkCandidateDto,
  type SessionResponseDto,
} from "@aeropool/shared";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { CarFront, ShieldCheck, Users } from "lucide-react";
import { AccountSwitchButton } from "@/components/auth/account-switch-button";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { StateBanner } from "@/components/ui/aero-primitives";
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
import { getDashboardPathForRole } from "@/lib/route-guard";

type RegisterRole = "PASSENGER" | "DRIVER";

function RegisterPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedDriver = searchParams.get("role")?.toLowerCase() === "driver";
  const { isLoaded, isSignedIn, user: authUser, getToken } = useSupabaseAuth();

  const [role, setRole] = useState<RegisterRole>(requestedDriver ? "DRIVER" : "PASSENGER");
  const [checkingExisting, setCheckingExisting] = useState(true);
  const [relinkCandidate, setRelinkCandidate] = useState<RelinkCandidateDto | null>(null);
  const [relinking, setRelinking] = useState(false);
  const [existingMismatch, setExistingMismatch] = useState<{
    role: "PASSENGER" | "DRIVER" | "ADMIN";
    email: string | null;
  } | null>(null);
  const [blockedAccount, setBlockedAccount] = useState<{
    code: string;
    message: string;
  } | null>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  // Passenger fields
  const [preferredTerminal, setPreferredTerminal] = useState<"T1" | "T2">("T2");
  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState("");
  const [documentType, setDocumentType] = useState<IdentityDocumentType>("PASSPORT");
  const [documentReference, setDocumentReference] = useState("");

  // Driver fields
  const [vehicleMakeModel, setVehicleMakeModel] = useState("");
  const [vehiclePlateNumber, setVehiclePlateNumber] = useState("");
  const [seatCapacity, setSeatCapacity] = useState("3");
  const [luggageCapacity, setLuggageCapacity] = useState("3");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [licenseExpiryDate, setLicenseExpiryDate] = useState("");
  const [rcNumber, setRcNumber] = useState("");
  const [commercialPermitRef, setCommercialPermitRef] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!authUser) return;
    const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
    const metaName =
      (typeof meta.full_name === "string" && meta.full_name.trim()) ||
      (typeof meta.name === "string" && meta.name.trim()) ||
      "";
    setFullName((prev) => prev || metaName);
    setEmail((prev) => prev || authUser.email || "");
    setPhone((prev) => prev || authUser.phone || "");
  }, [authUser]);

  useEffect(() => {
    let active = true;
    async function checkProfile() {
      if (!isLoaded) return;
      if (!isSignedIn) {
        if (active) setCheckingExisting(false);
        return;
      }

      try {
        const token = await getToken();
        if (!token) {
          if (active) setCheckingExisting(false);
          return;
        }
        const me = await apiFetch<SessionResponseDto>("/auth/me", { token });
        if (me.needsAccountRelink && me.relinkCandidate && active) {
          setRelinkCandidate(me.relinkCandidate);
          return;
        }
        if (me.user && active) {
          if (requestedDriver && me.user.role !== "DRIVER") {
            setExistingMismatch({ role: me.user.role, email: me.user.email });
            return;
          }
          router.replace(getDashboardPathForRole(me.user.role));
          return;
        }
      } catch (err) {
        if (active) {
          if (err instanceof ApiClientError && (err.code === "DEV_TEST_ACCOUNT_FORBIDDEN" || err.status === 403)) {
            setBlockedAccount({
              code: err.code || "ACCOUNT_RESTRICTED",
              message: err.message,
            });
          } else {
            setError(
              err instanceof Error
                ? err.message
                : "Unable to verify onboarding status with the backend API.",
            );
          }
        }
      } finally {
        if (active) setCheckingExisting(false);
      }
    }

    void checkProfile();
    return () => {
      active = false;
    };
  }, [isLoaded, isSignedIn, getToken, router, requestedDriver]);

  async function handleSubmitRegistration(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const token = await getToken();
      if (!token) {
        throw new Error("Session token missing. Please sign in again.");
      }

      const endpoint =
        role === "PASSENGER" ? "/auth/register/passenger" : "/auth/register/driver";
      const body =
        role === "PASSENGER"
          ? {
              fullName,
              email,
              phone,
              preferredTerminal,
              emergencyContactName,
              emergencyContactPhone,
              documentType,
              documentReference,
            }
          : {
              fullName,
              email,
              phone,
              vehicleMakeModel,
              vehiclePlateNumber,
              seatCapacity: Number(seatCapacity),
              luggageCapacity: Number(luggageCapacity),
              licenseNumber,
              licenseExpiryDate,
              rcNumber,
              commercialPermitRef,
            };

      const session = await apiFetch<SessionResponseDto>(endpoint, {
        method: "POST",
        token,
        body: JSON.stringify(body),
      });

      if (session.user) {
        router.push(getDashboardPathForRole(session.user.role));
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setLoading(false);
    }
  }

  if (!isLoaded || checkingExisting) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <StateBanner kind="loading" message="Checking your AeroPool onboarding status..." />
      </main>
    );
  }

  async function handleRelinkExistingAccount() {
    if (!relinkCandidate) return;
    setError(null);
    setRelinking(true);
    try {
      const token = await getToken();
      if (!token) {
        throw new Error("Session token missing. Please sign in again.");
      }
      const res = await apiFetch<SessionResponseDto>("/auth/relink", {
        method: "POST",
        token,
        body: JSON.stringify({ confirmEmail: relinkCandidate.email }),
      });
      if (res.user) {
        window.location.assign(getDashboardPathForRole(res.user.role));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to relink existing account.");
    } finally {
      setRelinking(false);
    }
  }

  if (relinkCandidate) {
    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <Card className="border-slate-200 bg-white shadow-aero-md">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#00897B]" aria-hidden="true" />
                Relink Existing Account
              </CardTitle>
              <Badge variant="sky">{relinkCandidate.role}</Badge>
            </div>
            <CardDescription>
              We found your existing AeroPool account for{" "}
              <strong className="text-[#0B1426]">{relinkCandidate.email}</strong> (role:{" "}
              <strong>{relinkCandidate.role}</strong>). Confirm to securely link it to your
              verified Supabase sign-in while preserving all bookings, payments, roles, and history.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {error && <StateBanner kind="error" message={error} />}
            <Button
              type="button"
              variant="teal"
              size="lg"
              className="w-full"
              disabled={relinking}
              onClick={() => void handleRelinkExistingAccount()}
            >
              {relinking ? "Relinking..." : `Confirm & Link ${relinkCandidate.role} Account`}
            </Button>
            <AccountSwitchButton
              redirectUrl="/sign-in"
              label="Sign Out & Use Another Account"
              variant="outline"
              className="w-full"
            />
          </CardContent>
        </Card>
      </main>
    );
  }

  if (blockedAccount) {
    const isDevBlocked = blockedAccount.code === "DEV_TEST_ACCOUNT_FORBIDDEN";
    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <Card className="border-slate-200 bg-white shadow-aero-md">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                {isDevBlocked ? "Development Test Account Blocked" : "Account Access Restricted"}
              </CardTitle>
              <Badge variant="danger">
                {isDevBlocked ? "BLOCKED IN PRODUCTION" : "ACCOUNT RESTRICTED"}
              </Badge>
            </div>
            <CardDescription>{blockedAccount.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            <StateBanner
              kind="error"
              message={
                isDevBlocked
                  ? "Onboarding is disabled for @example.com and @aeropool.local test emails in production. Sign out and sign in with an authorized real email address."
                  : "Onboarding is unavailable while this account is restricted."
              }
            />
            <AccountSwitchButton
              redirectUrl="/sign-in"
              label="Sign Out & Switch Account"
              variant="teal"
              size="lg"
              className="w-full"
            />
            <AccountSwitchButton
              redirectUrl="/"
              label="Sign Out"
              variant="outline"
              className="w-full"
            />
          </CardContent>
        </Card>
      </main>
    );
  }

  if (existingMismatch) {
    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <Card className="border-slate-200 bg-white shadow-aero-md">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Existing Account Active</CardTitle>
              <Badge variant="sky">{existingMismatch.role}</Badge>
            </div>
            <CardDescription>
              You are signed in as{" "}
              <strong className="text-[#0B1426]">
                {existingMismatch.email ?? "your active account"}
              </strong>{" "}
              ({existingMismatch.role}). Sign out first to register a separate Partner Driver
              account.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            <AccountSwitchButton
              redirectUrl="/sign-up?next=%2Fregister%3Frole%3Ddriver"
              label="Sign Out & Register Driver Account"
              variant="teal"
              size="lg"
              className="w-full"
            />
            <Link
              href={getDashboardPathForRole(existingMismatch.role)}
              className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#0B1426] px-5 text-xs font-semibold text-white hover:bg-[#14233F]"
            >
              Go to {existingMismatch.role} Dashboard
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!isSignedIn) {
    const returnTarget = requestedDriver ? "?next=%2Fregister%3Frole%3Ddriver" : "";
    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <Card>
          <CardHeader>
            <CardTitle>
              {requestedDriver ? "Partner Driver Registration" : "Sign In First"}
            </CardTitle>
            <CardDescription>
              Authenticate with Email & Password or Google via Supabase Auth before completing your
              AeroPool {requestedDriver ? "Partner Driver" : "Passenger or Driver"} profile.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Link
              href={`/sign-in${returnTarget}`}
              className="inline-flex min-h-[42px] items-center rounded-lg bg-[#0B1426] px-5 text-sm font-semibold text-white hover:bg-[#14233F]"
            >
              Sign In
            </Link>
            <Link
              href={`/sign-up${returnTarget}`}
              className="inline-flex min-h-[42px] items-center rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-[#0B1426] hover:bg-slate-50"
            >
              Sign Up
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <Card>
        <CardHeader className="aero-hero-bg rounded-t-2xl text-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-xl text-white sm:text-2xl">
              Complete AeroPool Onboarding
            </CardTitle>
            <Badge variant="sky">Verification starts as PENDING</Badge>
          </div>
          <CardDescription className="text-slate-300">
            Register as a Passenger or registered partner taxi Driver. Administrator accounts
            require authorized provisioning and cannot be self-registered.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 pt-6">
          {error && <StateBanner kind="error" message={error} />}

          <form onSubmit={handleSubmitRegistration} className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Select account type">
              <button
                type="button"
                role="radio"
                aria-checked={role === "PASSENGER"}
                onClick={() => setRole("PASSENGER")}
                className={`flex min-h-[68px] items-center gap-3 rounded-xl border p-3.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] ${
                  role === "PASSENGER"
                    ? "border-[#00BFA6] bg-[#E6F9F6] shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    role === "PASSENGER"
                      ? "bg-[#00BFA6] text-[#0B1426]"
                      : "bg-slate-100 text-[#0B1426]"
                  }`}
                >
                  <Users className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-display text-sm font-bold text-[#0B1426]">Passenger</p>
                  <p className="text-xs text-slate-600">Share cabs & split BOM airport fares</p>
                </div>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={role === "DRIVER"}
                onClick={() => setRole("DRIVER")}
                className={`flex min-h-[68px] items-center gap-3 rounded-xl border p-3.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] ${
                  role === "DRIVER"
                    ? "border-[#0B1426] bg-[#F0F9FF] shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    role === "DRIVER"
                      ? "bg-[#0B1426] text-[#38BDF8]"
                      : "bg-slate-100 text-[#0B1426]"
                  }`}
                >
                  <CarFront className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-display text-sm font-bold text-[#0B1426]">Partner Driver</p>
                  <p className="text-xs text-slate-600">Guaranteed payouts & BOM terminal pickups</p>
                </div>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Full Name</label>
                <Input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Email</label>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium">
                  Contact Phone (Optional, E.164 format e.g. +919876543210)
                </label>
                <Input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+919876543210"
                />
              </div>
            </div>

            {role === "PASSENGER" ? (
              <div className="space-y-3 border-t border-border pt-4">
                <p className="text-xs font-semibold uppercase text-muted-foreground">
                  Passenger Identity & BOM Terminal Preference
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Document Type</label>
                    <select
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                      value={documentType}
                      onChange={(e) =>
                        setDocumentType(e.target.value as IdentityDocumentType)
                      }
                    >
                      {IDENTITY_DOCUMENT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">
                      Document Reference (Masked/ID)
                    </label>
                    <Input
                      value={documentReference}
                      onChange={(e) => setDocumentReference(e.target.value)}
                      placeholder={
                        documentType === "AADHAAR_REDACTED"
                          ? "XXXX-XXXX-1234"
                          : "e.g. Z1234567"
                      }
                      required
                    />
                    {documentType === "AADHAAR_REDACTED" && (
                      <p className="text-[11px] text-muted-foreground">
                        Enter a masked reference only (e.g. XXXX-XXXX-1234), never a full 12-digit Aadhaar number.
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Preferred BOM Terminal</label>
                    <select
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                      value={preferredTerminal}
                      onChange={(e) => setPreferredTerminal(e.target.value as "T1" | "T2")}
                    >
                      <option value="T1">Terminal 1 (Domestic)</option>
                      <option value="T2">Terminal 2 (International)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">
                      Emergency Contact Phone (Optional)
                    </label>
                    <Input
                      value={emergencyContactPhone}
                      onChange={(e) => setEmergencyContactPhone(e.target.value)}
                      placeholder="+919800000000"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">
                    Emergency Contact Name (Optional)
                  </label>
                  <Input
                    value={emergencyContactName}
                    onChange={(e) => setEmergencyContactName(e.target.value)}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 border-t border-border pt-4">
                <p className="text-xs font-semibold uppercase text-muted-foreground">
                  Vehicle & Driver Document Verification
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Vehicle Make & Model</label>
                    <Input
                      value={vehicleMakeModel}
                      onChange={(e) => setVehicleMakeModel(e.target.value)}
                      placeholder="Toyota Innova Hycross"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Plate Number</label>
                    <Input
                      value={vehiclePlateNumber}
                      onChange={(e) => setVehiclePlateNumber(e.target.value)}
                      placeholder="MH02AB1234"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Seat Capacity (1-6)</label>
                    <Input
                      type="number"
                      min={1}
                      max={6}
                      value={seatCapacity}
                      onChange={(e) => setSeatCapacity(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Luggage Capacity (1-8)</label>
                    <Input
                      type="number"
                      min={1}
                      max={8}
                      value={luggageCapacity}
                      onChange={(e) => setLuggageCapacity(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Driving License Number</label>
                    <Input
                      value={licenseNumber}
                      onChange={(e) => setLicenseNumber(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">License Expiry Date</label>
                    <Input
                      type="date"
                      value={licenseExpiryDate}
                      onChange={(e) => setLicenseExpiryDate(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Vehicle RC Number</label>
                    <Input
                      value={rcNumber}
                      onChange={(e) => setRcNumber(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">
                      Commercial Permit Ref (Optional)
                    </label>
                    <Input
                      value={commercialPermitRef}
                      onChange={(e) => setCommercialPermitRef(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}

            <Button type="submit" variant="teal" size="lg" className="w-full" disabled={loading}>
              {loading
                ? "Creating Account..."
                : `Complete ${role === "PASSENGER" ? "Passenger" : "Driver"} Registration`}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
          <StateBanner kind="loading" message="Loading AeroPool onboarding..." />
        </main>
      }
    >
      <RegisterPageContent />
    </Suspense>
  );
}

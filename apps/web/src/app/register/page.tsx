"use client";

import {
  IDENTITY_DOCUMENT_TYPES,
  type IdentityDocumentType,
  type SessionResponseDto,
} from "@aeropool/shared";
import { useAuth, useUser } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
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
import { apiFetch } from "@/lib/api-client";
import { getDashboardPathForRole } from "@/lib/route-guard";

type RegisterRole = "PASSENGER" | "DRIVER";

export default function RegisterPage() {
  const router = useRouter();
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user: clerkUser } = useUser();

  const [role, setRole] = useState<RegisterRole>("PASSENGER");
  const [checkingExisting, setCheckingExisting] = useState(true);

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
    if (!clerkUser) return;
    setFullName((prev) => prev || clerkUser.fullName || "");
    setEmail((prev) => prev || clerkUser.primaryEmailAddress?.emailAddress || "");
    setPhone((prev) => prev || clerkUser.primaryPhoneNumber?.phoneNumber || "");
  }, [clerkUser]);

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
        if (me.user && active) {
          router.replace(getDashboardPathForRole(me.user.role));
          return;
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to verify onboarding status with the backend API.",
          );
        }
      } finally {
        if (active) setCheckingExisting(false);
      }
    }

    void checkProfile();
    return () => {
      active = false;
    };
  }, [isLoaded, isSignedIn, getToken, router]);

  async function handleSubmitRegistration(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const token = await getToken();
      if (!token) {
        throw new Error("Clerk session token missing. Please sign in again.");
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
        <p className="text-sm text-muted-foreground">Checking account status...</p>
      </main>
    );
  }

  if (!isSignedIn) {
    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <Card>
          <CardHeader>
            <CardTitle>Sign In First</CardTitle>
            <CardDescription>
              Authenticate with Email or Google via Clerk before completing your AeroPool
              Passenger or Driver profile.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Link
              href="/sign-in"
              className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Sign In
            </Link>
            <Link
              href="/sign-up"
              className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium text-foreground"
            >
              Sign Up
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Complete AeroPool Onboarding</CardTitle>
            <Badge variant="outline">Verification starts as PENDING</Badge>
          </div>
          <CardDescription>
            Register as a Passenger or Driver. Administrator accounts require authorized
            provisioning and cannot be self-registered.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {error && (
            <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmitRegistration} className="space-y-4">
            <div className="flex gap-2">
              <Button
                type="button"
                variant={role === "PASSENGER" ? "default" : "outline"}
                onClick={() => setRole("PASSENGER")}
              >
                Passenger
              </Button>
              <Button
                type="button"
                variant={role === "DRIVER" ? "default" : "outline"}
                onClick={() => setRole("DRIVER")}
              >
                Driver
              </Button>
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

            <Button type="submit" className="w-full" disabled={loading}>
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

"use client";

import {
  IDENTITY_DOCUMENT_TYPES,
  type IdentityDocumentType,
  type SessionResponseDto,
} from "@aeropool/shared";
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
import { sendPhoneOtp, verifyPhoneOtp, type OtpChallengeHandle } from "@/lib/firebase";
import { getDashboardPathForRole } from "@/lib/route-guard";

type RegisterRole = "PASSENGER" | "DRIVER";

export default function RegisterPage() {
  const router = useRouter();
  const [role, setRole] = useState<RegisterRole>("PASSENGER");
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null);
  const [phone, setPhone] = useState("+91");
  const [otp, setOtp] = useState("");
  const [challenge, setChallenge] = useState<OtpChallengeHandle | null>(null);

  // Common fields
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");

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
    const raw = sessionStorage.getItem("aeropool_pending_registration");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { idToken?: string; phone?: string };
      if (parsed.idToken && parsed.phone) {
        setVerifiedToken(parsed.idToken);
        setPhone(parsed.phone);
      }
    } catch {
      sessionStorage.removeItem("aeropool_pending_registration");
    }
  }, []);

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const handle = await sendPhoneOtp(phone.trim(), "register-recaptcha");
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
      setVerifiedToken(idToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OTP verification failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmitRegistration(e: FormEvent) {
    e.preventDefault();
    if (!verifiedToken) return;
    setError(null);
    setLoading(true);

    try {
      const endpoint =
        role === "PASSENGER" ? "/auth/register/passenger" : "/auth/register/driver";
      const body =
        role === "PASSENGER"
          ? {
              idToken: verifiedToken,
              fullName,
              email,
              preferredTerminal,
              emergencyContactName,
              emergencyContactPhone,
              documentType,
              documentReference,
            }
          : {
              idToken: verifiedToken,
              fullName,
              email,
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
        body: JSON.stringify(body),
      });

      sessionStorage.removeItem("aeropool_pending_registration");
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

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Create AeroPool Account</CardTitle>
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

          {!verifiedToken ? (
            <div className="space-y-4">
              {!challenge ? (
                <form onSubmit={handleSendOtp} className="space-y-3">
                  <label className="block text-xs font-medium" htmlFor="reg-phone">
                    Step 1: Verify Phone Number (E.164)
                  </label>
                  <Input
                    id="reg-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+919876543210"
                    required
                  />
                  <Button type="submit" disabled={loading}>
                    {loading ? "Sending OTP..." : "Send OTP"}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Enter OTP for <strong>{challenge.phone}</strong>
                    {challenge.devOtpHint ? ` (mock dev code: ${challenge.devOtpHint})` : ""}.
                  </p>
                  <Input
                    inputMode="numeric"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="123456"
                    required
                  />
                  <Button type="submit" disabled={loading}>
                    {loading ? "Verifying..." : "Confirm Phone"}
                  </Button>
                </form>
              )}
              <div id="register-recaptcha" />
            </div>
          ) : (
            <form onSubmit={handleSubmitRegistration} className="space-y-4">
              <div className="rounded-md bg-secondary p-3 text-xs">
                Verified phone: <strong>{phone}</strong>
              </div>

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
                  <label className="text-xs font-medium">Email (Optional)</label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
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
                        placeholder="e.g. Z1234567"
                        required
                      />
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
          )}
        </CardContent>
      </Card>
    </main>
  );
}

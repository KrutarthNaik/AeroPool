"use client";

import type { VerificationStatus } from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";

export function DriverVerificationForm({
  currentStatus,
  initialLicenseNumber,
  initialLicenseExpiryDate,
  initialRcNumber,
  initialCommercialPermitRef,
}: {
  currentStatus: VerificationStatus;
  initialLicenseNumber: string;
  initialLicenseExpiryDate: string;
  initialRcNumber: string;
  initialCommercialPermitRef: string | null;
}) {
  const router = useRouter();
  const { getToken } = useSupabaseAuth();
  const [licenseNumber, setLicenseNumber] = useState(initialLicenseNumber);
  const [licenseExpiryDate, setLicenseExpiryDate] = useState(
    initialLicenseExpiryDate.slice(0, 10),
  );
  const [rcNumber, setRcNumber] = useState(initialRcNumber);
  const [commercialPermitRef, setCommercialPermitRef] = useState(
    initialCommercialPermitRef ?? "",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      const token = await getToken();
      await apiFetch("/driver/verification", {
        method: "PATCH",
        token,
        body: JSON.stringify({
          licenseNumber,
          licenseExpiryDate,
          rcNumber,
          commercialPermitRef,
        }),
      });
      setMessage("Driver documents submitted. Status is PENDING review.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 border-t border-border pt-4">
      <p className="text-xs font-medium text-muted-foreground">
        {currentStatus === "REJECTED"
          ? "Resubmit driver compliance documents:"
          : "Update driver documents (resets status to PENDING):"}
      </p>
      {error && <p className="text-xs text-red-700">{error}</p>}
      {message && <p className="text-xs text-emerald-700">{message}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          value={licenseNumber}
          onChange={(e) => setLicenseNumber(e.target.value)}
          placeholder="License number"
          required
        />
        <Input
          type="date"
          value={licenseExpiryDate}
          onChange={(e) => setLicenseExpiryDate(e.target.value)}
          required
        />
        <Input
          value={rcNumber}
          onChange={(e) => setRcNumber(e.target.value)}
          placeholder="RC number"
          required
        />
        <Input
          value={commercialPermitRef}
          onChange={(e) => setCommercialPermitRef(e.target.value)}
          placeholder="Commercial permit ref (optional)"
        />
      </div>
      <Button type="submit" size="sm" disabled={saving}>
        {saving ? "Submitting..." : "Submit Documents"}
      </Button>
    </form>
  );
}

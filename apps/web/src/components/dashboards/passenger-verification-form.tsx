"use client";

import {
  IDENTITY_DOCUMENT_TYPES,
  type IdentityDocumentType,
  type VerificationStatus,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";

export function PassengerVerificationForm({
  currentStatus,
  initialDocumentType,
  initialDocumentReference,
}: {
  currentStatus: VerificationStatus;
  initialDocumentType: IdentityDocumentType | null;
  initialDocumentReference: string | null;
}) {
  const router = useRouter();
  const { getToken } = useSupabaseAuth();
  const [documentType, setDocumentType] = useState<IdentityDocumentType>(
    initialDocumentType ?? "PASSPORT",
  );
  const [documentReference, setDocumentReference] = useState(
    initialDocumentReference ?? "",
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
      await apiFetch("/passenger/verification", {
        method: "PATCH",
        token,
        body: JSON.stringify({ documentType, documentReference }),
      });
      setMessage("Identity document submitted. Status is PENDING review.");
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
          ? "Resubmit identity verification details for review:"
          : "Update submitted identity document (resets status to PENDING):"}
      </p>
      {error && <p className="text-xs text-red-700">{error}</p>}
      {message && <p className="text-xs text-emerald-700">{message}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <select
          className="h-10 rounded-md border border-border bg-background px-3 text-sm"
          value={documentType}
          onChange={(e) => setDocumentType(e.target.value as IdentityDocumentType)}
        >
          {IDENTITY_DOCUMENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <Input
          value={documentReference}
          onChange={(e) => setDocumentReference(e.target.value)}
          placeholder="Document reference"
          required
        />
      </div>
      <Button type="submit" size="sm" disabled={saving}>
        {saving ? "Submitting..." : "Submit for Review"}
      </Button>
    </form>
  );
}

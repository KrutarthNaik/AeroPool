"use client";

import type { TripCompanionDto } from "@aeropool/shared";
import { Trash2, UserCheck, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";

export function AeroShieldTripCompanions({
  tripId,
  seatCount,
}: {
  tripId: string;
  seatCount: number;
}) {
  const { getToken } = useSupabaseAuth();
  const required = Math.max(0, seatCount - 1);
  const [companions, setCompanions] = useState<TripCompanionDto[]>([]);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [docRef, setDocRef] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const res = await apiFetch<{ success: true; companions: TripCompanionDto[] }>(
        `/aeroshield/trips/${encodeURIComponent(tripId)}/companions`,
        { token },
      );
      setCompanions(res.companions);
    } catch {
      // Keep trip list usable if offline
    }
  }, [getToken, tripId]);

  useEffect(() => {
    if (required > 0) void load();
  }, [load, required]);

  if (required <= 0) return null;

  const verifiedAdults = companions.filter(
    (c) => c.isAdult && c.verificationStatus === "VERIFIED",
  ).length;

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setBusy("add");
    setError(null);
    try {
      const token = await getToken();
      await apiFetch(`/aeroshield/trips/${encodeURIComponent(tripId)}/companions`, {
        method: "POST",
        token,
        body: JSON.stringify({
          fullName: fullName.trim(),
          isAdult: true,
          linkedUserEmail: email.trim() || undefined,
          documentType: docRef.trim() ? "PASSPORT" : undefined,
          documentReferenceMasked: docRef.trim() || undefined,
          consentConfirmed: true,
        }),
      });
      setFullName("");
      setEmail("");
      setDocRef("");
      setConsent(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register companion.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(id: string) {
    setBusy(id);
    setError(null);
    try {
      const token = await getToken();
      await apiFetch(`/aeroshield/companions/${encodeURIComponent(id)}`, {
        method: "DELETE",
        token,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove companion.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-[#0B1426]">
          <UserCheck className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
          Accompanying Adult Travellers ({verifiedAdults}/{required} verified)
        </span>
        <Badge variant={verifiedAdults >= required ? "emerald" : "warning"}>
          {verifiedAdults >= required ? "All Verified" : "Verification Required"}
        </Badge>
      </div>
      {error && <p className="text-rose-700">{error}</p>}
      {companions.map((c) => (
        <div
          key={c.id}
          className="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 border border-slate-200"
        >
          <span>
            <strong className="text-[#0B1426]">{c.maskedName}</strong>{" "}
            {c.documentReferenceMasked ? `• ${c.documentReferenceMasked}` : ""}
          </span>
          <div className="flex items-center gap-1.5">
            <Badge
              variant={
                c.verificationStatus === "VERIFIED"
                  ? "emerald"
                  : c.verificationStatus === "REJECTED"
                    ? "danger"
                    : "warning"
              }
            >
              {c.verificationStatus}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-1.5 text-rose-700"
              disabled={busy === c.id}
              onClick={() => void handleDelete(c.id)}
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ))}
      {companions.length < required && (
        <form onSubmit={handleAdd} className="space-y-1.5 pt-1">
          <div className="grid gap-1.5 sm:grid-cols-3">
            <Input
              placeholder="Companion full name *"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              className="h-8 text-xs"
            />
            <Input
              type="email"
              placeholder="AeroPool email (optional)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-8 text-xs"
            />
            <Input
              placeholder="Masked ID ref (optional)"
              value={docRef}
              onChange={(e) => setDocRef(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              Companion consents to individual verification
            </label>
            <Button
              size="sm"
              type="submit"
              variant="teal"
              className="h-7 px-2.5"
              disabled={!consent || busy === "add"}
            >
              <UserPlus className="mr-1 h-3 w-3" aria-hidden="true" />
              Add Traveller
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

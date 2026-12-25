"use client";

import {
  SAFETY_CENTER_ACTIONS,
  type GuardianActivationResponseDto,
  type RideManifestDto,
  type RideMonitoringDto,
  type SafetyCenterAction,
  type SafetyCheckInResponse,
} from "@aeropool/shared";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  MapPin,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { StateBanner } from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";

const ACTION_LABELS: Readonly<Record<SafetyCenterAction, string>> = {
  DISCREET_ASSISTANCE: "Private Platform Assistance",
  REPORT_UNSAFE_DRIVING: "Report Unsafe Driving",
  REPORT_HARASSMENT: "Confidential Harassment Report",
  REQUEST_SAFE_EXIT: "Request Safe Exit",
  REQUEST_ALTERNATIVE_RIDE: "Request Alternative Ride",
  REPORT_DRIVER_SUBSTITUTION: "Report Driver / Vehicle Substitution",
  SAFETY_CANCEL_AND_REFUND: "Safety Cancel & Zero-Penalty Refund",
};

export function AeroShieldRideCenter({
  bookingId,
  bookingStatus,
  latitude,
  longitude,
  onChanged,
}: {
  bookingId: string;
  bookingStatus: string;
  latitude?: number | null;
  longitude?: number | null;
  onChanged?: () => void;
}) {
  const { getToken } = useSupabaseAuth();
  const [manifest, setManifest] = useState<RideManifestDto | null>(null);
  const [monitoring, setMonitoring] = useState<RideMonitoringDto | null>(null);
  const [guardianRes, setGuardianRes] = useState<GuardianActivationResponseDto | null>(null);
  const [helpAction, setHelpAction] = useState<SafetyCenterAction>("DISCREET_ASSISTANCE");
  const [helpSubject, setHelpSubject] = useState<"DRIVER" | "CO_PASSENGER" | "UNKNOWN">("UNKNOWN");
  const [helpNotes, setHelpNotes] = useState("");
  const [notifyGuardians, setNotifyGuardians] = useState(false);
  const [safeExitInfo, setSafeExitInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const [mRes, monRes] = await Promise.all([
        apiFetch<{ success: true; manifest: RideManifestDto }>(
          `/aeroshield/rides/${encodeURIComponent(bookingId)}/manifest`,
          { token },
        ),
        apiFetch<{ success: true; monitoring: RideMonitoringDto }>(
          `/aeroshield/rides/${encodeURIComponent(bookingId)}/monitoring`,
          { token },
        ),
      ]);
      setManifest(mRes.manifest);
      setMonitoring(monRes.monitoring);
    } catch {
      // Keep parent panel functional even if AeroShield endpoint fails transiently.
    }
  }, [bookingId, getToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleConfirmManifest() {
    if (!manifest) return;
    setBusy("manifest");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; manifest: RideManifestDto }>(
        `/aeroshield/rides/${encodeURIComponent(bookingId)}/manifest/confirm`,
        {
          method: "POST",
          token,
          body: JSON.stringify({
            manifestVersion: manifest.manifestVersion,
            confirmed: true,
          }),
        },
      );
      setManifest(res.manifest);
      setNotice(`Manifest v${res.manifest.manifestVersion} confirmed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm manifest.");
    } finally {
      setBusy(null);
    }
  }

  async function handleActivateGuardian() {
    setBusy("guardian");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<GuardianActivationResponseDto & { success: true }>(
        `/aeroshield/rides/${encodeURIComponent(bookingId)}/guardian/activate`,
        {
          method: "POST",
          token,
          body: JSON.stringify({ expiresInMinutes: 180, shareOwnAreaOnly: true }),
        },
      );
      setGuardianRes(res);
      setNotice("Guardian Mode activated (stops automatically on your drop-off).");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to activate Guardian Mode.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCheckIn(response: SafetyCheckInResponse) {
    setBusy(`ci-${response}`);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(`/aeroshield/rides/${encodeURIComponent(bookingId)}/check-ins`, {
        method: "POST",
        token,
        body: JSON.stringify({ response }),
      });
      setNotice(
        response === "SAFE"
          ? "Check-in saved: I am safe."
          : "Private safety request logged for AeroPool review.",
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record check-in.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSafetyAction() {
    setBusy("action");
    setError(null);
    setNotice(null);
    setSafeExitInfo(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{
        success: true;
        emergencyNote: string;
        safeExitLandmarks?: Array<{ name: string; area: string; note: string }>;
        cancellation?: { note: string };
      }>("/aeroshield/safety-center/actions", {
        method: "POST",
        token,
        body: JSON.stringify({
          action: helpAction,
          rideBookingId: bookingId,
          subjectType: helpSubject,
          latitude: latitude ?? undefined,
          longitude: longitude ?? undefined,
          notes: helpNotes.trim() || `${ACTION_LABELS[helpAction]} requested by passenger.`,
          notifyGuardians,
          discreet: true,
        }),
      });
      setHelpNotes("");
      setNotice(res.cancellation?.note ?? res.emergencyNote);
      if (res.safeExitLandmarks?.length) {
        setSafeExitInfo(
          res.safeExitLandmarks.map((l) => `${l.name} (${l.area}): ${l.note}`).join(" | "),
        );
      }
      onChanged?.();
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit safety request.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSafeArrival() {
    setBusy("arrival");
    setError(null);
    try {
      const token = await getToken();
      await apiFetch(`/aeroshield/rides/${encodeURIComponent(bookingId)}/safe-arrival`, {
        method: "POST",
        token,
      });
      setNotice("Safe arrival confirmed. Thank you for travelling with AeroShield.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm arrival.");
    } finally {
      setBusy(null);
    }
  }

  async function handleQuickBlock(targetRole: "DRIVER" | "CO_PASSENGER", dropOffOrder?: number) {
    setBusy(`blk-${targetRole}`);
    setError(null);
    try {
      const token = await getToken();
      await apiFetch("/aeroshield/blocks", {
        method: "POST",
        token,
        body: JSON.stringify({
          rideBookingId: bookingId,
          targetRole,
          targetDropOffOrder: dropOffOrder,
          scope: targetRole === "DRIVER" ? "DRIVER" : "CO_PASSENGER",
          note: "Never Match Again preference set from ride card",
        }),
      });
      setNotice("Private Never Match Again block saved. Your identity will not be disclosed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save private block.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-[#0B1426]/15 bg-white p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1426]">
          <ShieldCheck className="h-4 w-4 text-[#00897B]" aria-hidden="true" />
          AeroShield Safety Center
        </p>
        <a
          href="tel:112"
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
        >
          <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
          Call 112 (Manual)
        </a>
      </div>

      {error && <StateBanner kind="error" message={error} />}
      {notice && <StateBanner kind="success" message={notice} />}
      {safeExitInfo && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900">
          <p className="flex items-center gap-1 font-semibold">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            Nearest Well-Lit Public Safe-Exit Landmarks:
          </p>
          <p className="mt-1">{safeExitInfo}</p>
        </div>
      )}

      {/* Mutual Boarding Manifest */}
      {manifest && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-[#0B1426]">
              <UserCheck className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
              Mutual Boarding Manifest (v{manifest.manifestVersion})
            </span>
            <Badge variant={manifest.requiresReconsent ? "warning" : "emerald"}>
              {manifest.requiresReconsent ? "Consent Required" : "Confirmed"}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {manifest.safetyPreferences.womenOnlyPassengers && (
              <Badge variant="sky">Women-Only Pool</Badge>
            )}
            {manifest.safetyPreferences.womanDriverRequired && (
              <Badge variant="sky">Woman Driver Required</Badge>
            )}
            {manifest.safetyPreferences.noSoloLegRequired && (
              <Badge variant="sky">No Solo Leg</Badge>
            )}
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {manifest.passengers.map((p) => (
              <div
                key={`${p.dropOffOrder}-${p.maskedFirstName}`}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]"
              >
                <span>
                  <strong className="text-[#0B1426]">
                    {p.maskedFirstName}
                    {p.isCurrentUser ? " (You)" : ""}
                  </strong>{" "}
                  • {p.completedJourneyCount} verified rides
                </span>
                <div className="flex items-center gap-1">
                  <Badge variant={p.verificationStatus === "VERIFIED" ? "emerald" : "warning"}>
                    {p.verificationStatus}
                  </Badge>
                  {!p.allCompanionsVerified && <Badge variant="danger">Guest Unverified</Badge>}
                </div>
              </div>
            ))}
          </div>
          {manifest.requiresReconsent && (
            <Button
              size="sm"
              variant="teal"
              disabled={busy === "manifest"}
              onClick={() => void handleConfirmManifest()}
            >
              Confirm Updated Manifest (v{manifest.manifestVersion})
            </Button>
          )}
        </div>
      )}

      {/* Proactive Monitoring & Private Check-Ins */}
      {monitoring && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <p className="text-[11px] text-slate-600">{monitoring.monitoringHonestyNotice}</p>
          {monitoring.anomalies.length > 0 && (
            <div className="space-y-1">
              {monitoring.anomalies.slice(0, 2).map((a) => (
                <div
                  key={a.id}
                  className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{a.summary}</span>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void handleCheckIn("SAFE")}
            >
              <CheckCircle2 className="mr-1 h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
              I am safe
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void handleCheckIn("NEED_ASSISTANCE")}
            >
              I need assistance
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-rose-300 text-rose-700"
              disabled={busy !== null}
              onClick={() => void handleCheckIn("EMERGENCY")}
            >
              Emergency help
            </Button>
          </div>
        </div>
      )}

      {/* Guardian Quick-Share */}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[#0B1426]">Guardian Mode (Own Destination Only)</span>
          <Button
            size="sm"
            variant="teal"
            disabled={busy === "guardian"}
            onClick={() => void handleActivateGuardian()}
          >
            Activate Guardian Mode
          </Button>
        </div>
        {guardianRes && (
          <div className="space-y-1.5 rounded-md border border-[#00BFA6]/30 bg-[#E6F9F6] p-2.5 text-[11px] text-[#0B1426]">
            <p className="break-all font-medium">
              Link:{" "}
              <a href={guardianRes.shareLink.shareUrl} className="underline">
                {guardianRes.shareLink.shareUrl}
              </a>
            </p>
            <p className="text-slate-600">{guardianRes.emergencyNote}</p>
            {guardianRes.notifications.map((n) => (
              <p key={n.id}>
                • {n.contactName}: <strong>{n.deliveryStatus}</strong> ({n.channelUsed})
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Discreet Assistance, Safe Exit & Reporting */}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <p className="flex items-center gap-1.5 font-semibold text-[#0B1426]">
          <ShieldAlert className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
          Discreet Help & Safe Exit (Confidential)
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            value={helpAction}
            onChange={(e) => setHelpAction(e.target.value as SafetyCenterAction)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-[#0B1426]"
          >
            {SAFETY_CENTER_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </select>
          <select
            value={helpSubject}
            onChange={(e) => setHelpSubject(e.target.value as "DRIVER" | "CO_PASSENGER" | "UNKNOWN")}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-[#0B1426]"
          >
            <option value="UNKNOWN">General / Unspecified</option>
            <option value="DRIVER">About Driver / Vehicle</option>
            <option value="CO_PASSENGER">About Co-Passenger</option>
          </select>
        </div>
        <Input
          placeholder="Describe confidentially (never shared with driver or co-passengers)..."
          value={helpNotes}
          onChange={(e) => setHelpNotes(e.target.value)}
          className="text-xs"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
            <input
              type="checkbox"
              checked={notifyGuardians}
              onChange={(e) => setNotifyGuardians(e.target.checked)}
            />
            Notify my trusted contacts
          </label>
          <Button
            size="sm"
            variant="outline"
            className="border-rose-300 text-rose-700"
            disabled={busy === "action"}
            onClick={() => void handleSafetyAction()}
          >
            Submit Confidentially
          </Button>
        </div>
      </div>

      {/* Post-Ride Safe Arrival & Private Blocks */}
      {(bookingStatus === "COMPLETED" || bookingStatus === "CANCELLED") && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2">
          <Button
            size="sm"
            variant="teal"
            disabled={busy === "arrival"}
            onClick={() => void handleSafeArrival()}
          >
            Confirm Safe Arrival
          </Button>
          {manifest?.driver && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy === "blk-DRIVER"}
              onClick={() => void handleQuickBlock("DRIVER")}
            >
              <Ban className="mr-1 h-3 w-3" aria-hidden="true" />
              Never Match Driver
            </Button>
          )}
          {manifest?.passengers.some((p) => !p.isCurrentUser) && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy === "blk-CO_PASSENGER"}
              onClick={() =>
                void handleQuickBlock(
                  "CO_PASSENGER",
                  manifest.passengers.find((p) => !p.isCurrentUser)?.dropOffOrder,
                )
              }
            >
              <Ban className="mr-1 h-3 w-3" aria-hidden="true" />
              Never Match Co-Passenger
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

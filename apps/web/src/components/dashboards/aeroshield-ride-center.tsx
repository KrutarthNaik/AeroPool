"use client";

import {
  SAFE_EXIT_NON_GUARANTEE_DISCLAIMER,
  SAFETY_CENTER_ACTIONS,
  type GuardianActivationResponseDto,
  type PassengerEmergencyIncidentDto,
  type RideManifestDto,
  type RideMonitoringDto,
  type SafetyCenterAction,
  type SafetyCheckInResponse,
} from "@aeropool/shared";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  EyeOff,
  MapPin,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { StateBanner } from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createClientIncidentId,
  enqueuePendingSos,
  flushPendingSos,
  getEmergencyStateTone,
  listPendingSos,
  type QueuedSosRequest,
} from "@/lib/aeroshield-offline-queue";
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

function tryQuickGps(timeoutMs = 1500): Promise<{
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  heading?: number;
  speedKmh?: number;
  reason?: string;
}> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return Promise.resolve({ reason: "Geolocation unavailable in browser" });
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ reason: "Timed out waiting for GPS (SOS sent immediately)" });
      }
    }, timeoutMs);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined,
          heading:
            typeof pos.coords.heading === "number" && Number.isFinite(pos.coords.heading)
              ? pos.coords.heading
              : undefined,
          speedKmh:
            typeof pos.coords.speed === "number" && Number.isFinite(pos.coords.speed)
              ? Math.max(0, pos.coords.speed * 3.6)
              : undefined,
        });
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ reason: err.message || "Location permission denied" });
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: timeoutMs },
    );
  });
}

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
  const [activeIncident, setActiveIncident] = useState<PassengerEmergencyIncidentDto | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [sharingPassengerGps, setSharingPassengerGps] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);

  const [guardianRes, setGuardianRes] = useState<GuardianActivationResponseDto | null>(null);
  const [continueOnExit, setContinueOnExit] = useState(true);
  const [helpAction, setHelpAction] = useState<SafetyCenterAction>("DISCREET_ASSISTANCE");
  const [helpSubject, setHelpSubject] = useState<"DRIVER" | "CO_PASSENGER" | "UNKNOWN">("UNKNOWN");
  const [helpNotes, setHelpNotes] = useState("");
  const [notifyGuardians, setNotifyGuardians] = useState(false);
  const [safeExitInfo, setSafeExitInfo] = useState<string | null>(null);

  // Optional Post-Ride Arrival Check-In state
  const [arrivalReached, setArrivalReached] = useState<boolean>(true);
  const [arrivalUncomfortable, setArrivalUncomfortable] = useState(false);
  const [arrivalNote, setArrivalNote] = useState("");
  const [arrivalBlockDriver, setArrivalBlockDriver] = useState(false);
  const [arrivalNotifyGuardians, setArrivalNotifyGuardians] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sendSosPayload = useCallback(
    async (payload: QueuedSosRequest) => {
      const token = await getToken();
      if (!token) throw new Error("Authentication required.");
      const res = await apiFetch<{ success: true; incident: PassengerEmergencyIncidentDto }>(
        "/aeroshield/sos",
        {
          method: "POST",
          token,
          body: JSON.stringify({
            rideBookingId: payload.rideBookingId,
            mode: payload.mode,
            clientIncidentId: payload.clientIncidentId,
            notes: payload.notes,
            latitude: payload.latitude,
            longitude: payload.longitude,
            accuracyMeters: payload.accuracyMeters,
            heading: payload.heading,
            speedKmh: payload.speedKmh,
            gpsUnavailableReason: payload.gpsUnavailableReason,
            notifyTrustedContacts: payload.notifyTrustedContacts,
            safeExitRequested: payload.safeExitRequested,
            alternativeRideRequested: payload.alternativeRideRequested,
            passengerExitedVehicle: payload.passengerExitedVehicle,
            postExitLocationConsent: payload.postExitLocationConsent,
          }),
        },
      );
      setActiveIncident(res.incident);
      return res.incident;
    },
    [getToken],
  );

  const loadData = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const [mRes, monRes, incRes] = await Promise.all([
        apiFetch<{ success: true; manifest: RideManifestDto }>(
          `/aeroshield/rides/${encodeURIComponent(bookingId)}/manifest`,
          { token },
        ),
        apiFetch<{ success: true; monitoring: RideMonitoringDto }>(
          `/aeroshield/rides/${encodeURIComponent(bookingId)}/monitoring`,
          { token },
        ),
        apiFetch<{ success: true; incidents: PassengerEmergencyIncidentDto[] }>(
          "/aeroshield/incidents/my",
          { token },
        ),
      ]);
      setManifest(mRes.manifest);
      setMonitoring(monRes.monitoring);
      const rideInc =
        incRes.incidents.find(
          (i) => i.rideBookingId === bookingId && i.status !== "RESOLVED",
        ) ??
        incRes.incidents.find((i) => i.rideBookingId === bookingId) ??
        null;
      setActiveIncident(rideInc);
      setPendingOfflineCount(listPendingSos().length);
    } catch {
      // Keep parent panel functional even if AeroShield endpoint fails transiently.
    }
  }, [bookingId, getToken]);

  useEffect(() => {
    void loadData();
    const onOnline = () => {
      void flushPendingSos(async (item) => {
        await sendSosPayload(item);
      }).then((res) => {
        setPendingOfflineCount(res.remaining);
        if (res.sent > 0) {
          setNotice(`${res.sent} queued SOS alert(s) delivered to server after reconnecting.`);
        }
      });
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [loadData, sendSosPayload]);

  async function triggerSos(
    mode: "EMERGENCY_SOS" | "SILENT_SOS",
    opts?: { safeExitRequested?: boolean; alternativeRideRequested?: boolean; notes?: string },
  ) {
    setBusy(mode);
    setError(null);
    setNotice(null);
    const clientIncidentId = createClientIncidentId();
    // Never delay SOS waiting for GPS — fallback to last known cab coord or send without GPS after 1.5s.
    const geo = await tryQuickGps(1500);
    const lat = geo.latitude ?? (typeof latitude === "number" ? latitude : undefined);
    const lng = geo.longitude ?? (typeof longitude === "number" ? longitude : undefined);

    const payload: QueuedSosRequest = {
      clientIncidentId,
      rideBookingId: bookingId,
      mode,
      notes: opts?.notes,
      latitude: lat,
      longitude: lng,
      accuracyMeters: geo.accuracyMeters,
      heading: geo.heading,
      speedKmh: geo.speedKmh,
      gpsUnavailableReason: lat === undefined ? geo.reason : undefined,
      notifyTrustedContacts: true,
      safeExitRequested: Boolean(opts?.safeExitRequested),
      alternativeRideRequested: Boolean(opts?.alternativeRideRequested),
      passengerExitedVehicle: false,
      postExitLocationConsent: Boolean(opts?.safeExitRequested),
      queuedAt: new Date().toISOString(),
    };

    try {
      const incident = await sendSosPayload(payload);
      setNotice(incident.emergencyNote);
      onChanged?.();
    } catch {
      const q = enqueuePendingSos(payload);
      setPendingOfflineCount(q.length);
      setError(
        "SOS NOT DELIVERED (offline or server unreachable). Saved locally and will retry automatically when online. Please dial 112 directly if you are in immediate danger.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function toggleIndependentPassengerGps(enable: boolean, exited = false) {
    if (!activeIncident) return;
    setBusy("pax-gps");
    setError(null);
    setGpsNotice(null);
    try {
      const token = await getToken();
      await apiFetch(
        `/aeroshield/incidents/${encodeURIComponent(activeIncident.id)}/location-consent`,
        {
          method: "POST",
          token,
          body: JSON.stringify({
            consentGranted: enable,
            passengerExitedVehicle: exited ? true : activeIncident.passengerExitedVehicle,
          }),
        },
      );
      if (!enable) {
        if (watchIdRef.current !== null && navigator.geolocation) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
        setSharingPassengerGps(false);
        setGpsNotice("Independent emergency GPS sharing stopped and consent revoked.");
        await loadData();
        return;
      }

      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        setGpsNotice("Browser geolocation unavailable. Call 112 directly if needed.");
        return;
      }
      setSharingPassengerGps(true);
      setGpsNotice(
        exited
          ? "Post-exit emergency GPS sharing enabled (active only while this tab stays open)."
          : "Independent passenger GPS sharing enabled (active while tab stays open).",
      );
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          void (async () => {
            try {
              const t = await getToken();
              await apiFetch(
                `/aeroshield/incidents/${encodeURIComponent(activeIncident.id)}/location`,
                {
                  method: "POST",
                  token: t,
                  body: JSON.stringify({
                    latitude: pos.coords.latitude,
                    longitude: pos.coords.longitude,
                    accuracyMeters: Number.isFinite(pos.coords.accuracy)
                      ? pos.coords.accuracy
                      : undefined,
                    heading:
                      typeof pos.coords.heading === "number" && Number.isFinite(pos.coords.heading)
                        ? pos.coords.heading
                        : undefined,
                    speedKmh:
                      typeof pos.coords.speed === "number" && Number.isFinite(pos.coords.speed)
                        ? Math.max(0, pos.coords.speed * 3.6)
                        : undefined,
                    consentGranted: true,
                    isPostExit: exited || activeIncident.passengerExitedVehicle,
                  }),
                },
              );
            } catch {
              // Transient network error ignored — next ping retries.
            }
          })();
        },
        (err) => {
          setSharingPassengerGps(false);
          setGpsNotice(`GPS permission denied or unavailable: ${err.message}`);
        },
        { enableHighAccuracy: true, maximumAge: 5_000, timeout: 10_000 },
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update GPS consent.");
    } finally {
      setBusy(null);
    }
  }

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
          body: JSON.stringify({
            expiresInMinutes: 180,
            shareOwnAreaOnly: true,
            continueOnEmergencyExit: continueOnExit,
          }),
        },
      );
      setGuardianRes(res);
      setNotice(
        continueOnExit
          ? "Guardian Mode Plus activated (emergency post-exit continuity enabled)."
          : "Guardian Mode activated (stops automatically on your drop-off).",
      );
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
          : response === "UNCOMFORTABLE"
            ? "Private discomfort alert logged confidentially for AeroPool review (driver not notified)."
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
      const res = await apiFetch<{ success: true; incidentCreatedId: string | null }>(
        `/aeroshield/rides/${encodeURIComponent(bookingId)}/safe-arrival`,
        {
          method: "POST",
          token,
          body: JSON.stringify({
            reachedSafely: arrivalReached,
            experiencedUncomfortableBehavior: arrivalUncomfortable,
            reportConcern: Boolean(arrivalNote.trim()),
            concernNotes: arrivalNote.trim() || undefined,
            blockDriver: arrivalBlockDriver,
            notifyTrustedContacts: arrivalNotifyGuardians,
          }),
        },
      );
      setArrivalNote("");
      setNotice(
        res.incidentCreatedId
          ? "Confidential post-ride safety concern logged for human review. Payment is never blocked."
          : "Safe arrival confirmed. Thank you for travelling with AeroShield 2.0.",
      );
      await loadData();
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

  const isLive =
    bookingStatus === "DRIVER_ASSIGNED" ||
    bookingStatus === "PICKUP" ||
    bookingStatus === "IN_PROGRESS";

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
      {/* Persistent AeroShield 2.0 Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0F172A]">
          <ShieldCheck className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
          AeroShield 2.0 Protection
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {isLive && (
            <>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy !== null}
                onClick={() => void triggerSos("EMERGENCY_SOS")}
              >
                <AlertTriangle className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Emergency SOS
              </Button>
              <Button
                size="sm"
                variant="default"
                disabled={busy !== null}
                onClick={() => void triggerSos("SILENT_SOS")}
              >
                <EyeOff className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Silent SOS
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  void triggerSos("SILENT_SOS", {
                    safeExitRequested: true,
                    alternativeRideRequested: true,
                    notes: "Passenger requested safe exit & alternative verified ride.",
                  })
                }
              >
                Safe Exit
              </Button>
            </>
          )}
          <a
            href="tel:112"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1 text-[11px] font-bold text-[#B91C1C] hover:bg-red-100"
          >
            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
            Call 112 (Manual)
          </a>
        </div>
      </div>

      {pendingOfflineCount > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-300 bg-red-50 p-2.5 text-[11px] text-[#B91C1C]"
        >
          <span className="flex items-center gap-1.5 font-semibold">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {pendingOfflineCount} SOS alert(s) NOT DELIVERED yet (queued offline). Call 112 directly if in danger.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void flushPendingSos(async (item) => {
                await sendSosPayload(item);
              }).then((r) => setPendingOfflineCount(r.remaining))
            }
          >
            <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" />
            Retry Now
          </Button>
        </div>
      )}

      {/* Honest SOS Delivery & Independent GPS Continuity Panel */}
      {activeIncident && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/90 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={getEmergencyStateTone(activeIncident.deliveryState)}>
                {activeIncident.deliveryStateLabel}
              </Badge>
              {activeIncident.isSilent && <Badge variant="default">SILENT (NO CAB ALARM)</Badge>}
              {activeIncident.escalationLevel > 0 && (
                <Badge variant="danger">Escalated L{activeIncident.escalationLevel}</Badge>
              )}
            </div>
            <span className="text-[10px] text-[#64748B]">
              ID: {activeIncident.id.slice(-8)}
            </span>
          </div>
          <p className="text-[11px] text-[#334155]">{activeIncident.emergencyNote}</p>
          <div className="flex flex-wrap gap-2">
            {!sharingPassengerGps ? (
              <>
                <Button
                  size="sm"
                  variant="teal"
                  disabled={busy === "pax-gps"}
                  onClick={() => void toggleIndependentPassengerGps(true, false)}
                >
                  <Navigation className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Share My Live GPS
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === "pax-gps"}
                  onClick={() => void toggleIndependentPassengerGps(true, true)}
                >
                  I Exited Cab — Keep Sharing GPS
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy === "pax-gps"}
                onClick={() => void toggleIndependentPassengerGps(false, false)}
              >
                Stop & Revoke GPS Sharing
              </Button>
            )}
          </div>
          {gpsNotice && <p className="text-[11px] font-medium text-[#0F766E]">{gpsNotice}</p>}
          {activeIncident.safeExitRequested && activeIncident.safeExitLandmarks.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-[#92400E]">
              <p className="font-semibold">Informational Public Landmarks Nearby:</p>
              <p className="mt-0.5">
                {activeIncident.safeExitLandmarks
                  .map((l) => `${l.name} (${l.area})`)
                  .join(" • ")}
              </p>
              <p className="mt-1 text-[10px]">{SAFE_EXIT_NON_GUARANTEE_DISCLAIMER}</p>
            </div>
          )}
        </div>
      )}

      {error && <StateBanner kind="error" message={error} />}
      {notice && <StateBanner kind="success" message={notice} />}
      {safeExitInfo && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-[#92400E]">
          <p className="flex items-center gap-1 font-semibold">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            Nearby Public Safe-Exit Landmarks (Non-Guarantee):
          </p>
          <p className="mt-1">{safeExitInfo}</p>
          <p className="mt-1 text-[10px]">{SAFE_EXIT_NON_GUARANTEE_DISCLAIMER}</p>
        </div>
      )}

      {/* Mutual Boarding Manifest & Vehicle Change Consent */}
      {manifest && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
              <UserCheck className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
              Mutual Boarding Manifest (v{manifest.manifestVersion})
            </span>
            <Badge variant={manifest.requiresReconsent ? "warning" : "emerald"}>
              {manifest.requiresReconsent ? "Renewed Consent Required" : "Confirmed"}
            </Badge>
          </div>
          {manifest.driver && (
            <p className="text-[11px] text-[#334155]">
              Driver: <strong>{manifest.driver.displayName}</strong>{" "}
              ({manifest.driver.verified ? "Verified" : "Unverified"}) •{" "}
              <strong>{manifest.driver.vehicleMakeModel}</strong>
              {manifest.driver.vehicleColor ? ` (${manifest.driver.vehicleColor})` : ""} •{" "}
              <span className="font-mono font-semibold">{manifest.driver.vehiclePlateNumber}</span>
            </p>
          )}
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
                  <strong className="text-[#0F172A]">
                    {p.maskedFirstName}
                    {p.isCurrentUser ? " (You)" : ""}
                  </strong>{" "}
                  • {p.completedJourneyCount} rides
                </span>
                <div className="flex items-center gap-1">
                  <Badge variant={p.verificationStatus === "VERIFIED" ? "emerald" : "warning"}>
                    {p.verificationStatus}
                  </Badge>
                  {!p.allCompanionsVerified && <Badge variant="danger">Guest Pending</Badge>}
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
              Confirm Updated Driver / Manifest (v{manifest.manifestVersion})
            </Button>
          )}
        </div>
      )}

      {/* Proactive Monitoring & 4-Option Private Safety Check-In */}
      {monitoring && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <p className="text-[11px] text-[#475569]">{monitoring.monitoringHonestyNotice}</p>
          {monitoring.anomalies.length > 0 && (
            <div className="space-y-1">
              {monitoring.anomalies.slice(0, 3).map((a) => (
                <div
                  key={a.id}
                  className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-[#92400E]"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{a.summary}</span>
                </div>
              ))}
            </div>
          )}
          <div className="grid gap-1.5 sm:grid-cols-4">
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void handleCheckIn("SAFE")}
            >
              <CheckCircle2 className="mr-1 h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
              I am safe
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void handleCheckIn("UNCOMFORTABLE")}
            >
              I feel uncomfortable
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
              variant="destructive"
              disabled={busy !== null}
              onClick={() => void triggerSos("EMERGENCY_SOS")}
            >
              Emergency SOS
            </Button>
          </div>
        </div>
      )}

      {/* Guardian Mode Plus */}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <span className="font-semibold text-[#0F172A]">Guardian Mode Plus</span>
            <label className="flex items-center gap-1.5 text-[11px] text-[#475569]">
              <input
                type="checkbox"
                checked={continueOnExit}
                onChange={(e) => setContinueOnExit(e.target.checked)}
              />
              Continue live sharing if I exit early during an emergency
            </label>
          </div>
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
          <div className="space-y-1.5 rounded-md border border-teal-200 bg-[#F0FDFA] p-2.5 text-[11px] text-[#0F172A]">
            <p className="break-all font-medium">
              Link:{" "}
              <a href={guardianRes.shareLink.shareUrl} className="underline">
                {guardianRes.shareLink.shareUrl}
              </a>
            </p>
            <p className="text-[#475569]">{guardianRes.emergencyNote}</p>
            {guardianRes.notifications.map((n) => (
              <p key={n.id}>
                • {n.contactName}: <strong>{n.deliveryStatus}</strong> ({n.channelUsed})
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Discreet Assistance, Safe Exit & Confidential Reporting */}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <p className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
          <ShieldAlert className="h-3.5 w-3.5 text-[#DC2626]" aria-hidden="true" />
          Discreet Help & Confidential Reporting
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            value={helpAction}
            onChange={(e) => setHelpAction(e.target.value as SafetyCenterAction)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-[#0F172A]"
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
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-[#0F172A]"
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
          <label className="flex items-center gap-1.5 text-[11px] text-[#475569]">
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
            className="border-red-200 text-[#B91C1C]"
            disabled={busy === "action"}
            onClick={() => void handleSafetyAction()}
          >
            Submit Confidentially
          </Button>
        </div>
      </div>

      {/* Optional Post-Ride Arrival Safety Check-In (never blocks UPI/Cash payment) */}
      {(bookingStatus === "COMPLETED" || bookingStatus === "CANCELLED") && (
        <div className="space-y-2.5 rounded-lg border border-teal-200 bg-[#F0FDFA]/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-[#0F172A]">
              Optional Post-Ride Arrival Safety Check
            </p>
            <span className="text-[10px] text-[#0F766E]">
              Optional — never blocks post-ride UPI or cash payment
            </span>
          </div>
          <div className="flex flex-wrap gap-4 text-[11px] text-[#334155]">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={arrivalReached}
                onChange={(e) => setArrivalReached(e.target.checked)}
              />
              Did you reach your destination safely?
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={arrivalUncomfortable}
                onChange={(e) => setArrivalUncomfortable(e.target.checked)}
              />
              Experienced uncomfortable behaviour
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={arrivalBlockDriver}
                onChange={(e) => setArrivalBlockDriver(e.target.checked)}
              />
              Block driver for future rides
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={arrivalNotifyGuardians}
                onChange={(e) => setArrivalNotifyGuardians(e.target.checked)}
              />
              Notify trusted contacts
            </label>
          </div>
          <Input
            placeholder="Optional confidential concern note..."
            value={arrivalNote}
            onChange={(e) => setArrivalNote(e.target.value)}
            className="bg-white text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="teal"
              disabled={busy === "arrival"}
              onClick={() => void handleSafeArrival()}
            >
              Submit Arrival Check-In
            </Button>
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
        </div>
      )}
    </div>
  );
}

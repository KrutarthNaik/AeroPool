"use client";

import {
  EMERGENCY_CONTACTS_INDIA,
  SAFETY_INCIDENT_CATEGORIES,
  type LiveRideTrackingDto,
  type NotificationLogDto,
  type SafetyIncidentCategory,
  type SafetySosAlertDto,
  type TripShareLinkDto,
} from "@aeropool/shared";
import { useAuth } from "@clerk/nextjs";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Link2,
  PhoneCall,
  Radio,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { LiveRideMap } from "@/components/maps/live-ride-map";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";
import { webEnv } from "@/lib/env";

export function LiveRideSafetyPanel({
  bookingId,
  bookingStatus,
  onStatusEvent,
}: {
  bookingId: string;
  bookingStatus: string;
  onStatusEvent?: () => void;
}) {
  const { getToken } = useAuth();
  const [tracking, setTracking] = useState<LiveRideTrackingDto | null>(null);
  const [connectionState, setConnectionState] = useState<
    "connecting" | "connected" | "reconnecting" | "disconnected"
  >("connecting");
  const [shareLinks, setShareLinks] = useState<TripShareLinkDto[]>([]);
  const [latestShareUrl, setLatestShareUrl] = useState<string | null>(null);
  const [recipientLabel, setRecipientLabel] = useState("");
  const [sosOpen, setSosOpen] = useState(false);
  const [sosNotes, setSosNotes] = useState("");
  const [sosAlert, setSosAlert] = useState<SafetySosAlertDto | null>(null);
  const [notifications, setNotifications] = useState<NotificationLogDto[]>([]);
  const [notifPermission, setNotifPermission] = useState<string>("unknown");
  const [rating, setRating] = useState(5);
  const [safetyCategory, setSafetyCategory] = useState<SafetyIncidentCategory>("NONE");
  const [feedbackComment, setFeedbackComment] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const [trackRes, linksRes, notifRes] = await Promise.all([
        apiFetch<{ success: true; tracking: LiveRideTrackingDto }>(
          `/safety/rides/${encodeURIComponent(bookingId)}/tracking`,
          { token },
        ),
        apiFetch<{ success: true; shareLinks: TripShareLinkDto[] }>(
          `/safety/rides/${encodeURIComponent(bookingId)}/share-links`,
          { token },
        ),
        apiFetch<{ success: true; notifications: NotificationLogDto[] }>(
          "/notifications/my",
          { token },
        ),
      ]);
      setTracking(trackRes.tracking);
      setShareLinks(linksRes.shareLinks);
      setNotifications(
        notifRes.notifications.filter((n) => !n.rideBookingId || n.rideBookingId === bookingId).slice(0, 5),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load live tracking.");
    }
  }, [bookingId, getToken]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setNotifPermission("Notification" in window ? Notification.permission : "unsupported");
    }
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    let active = true;
    let socket: Socket | null = null;

    async function connectSocket() {
      const token = await getToken();
      if (!active || !token) return;

      const wsOrigin = webEnv.wsUrl || window.location.origin;
      socket = io(wsOrigin, {
        auth: { token },
        transports: ["websocket", "polling"],
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 1500,
      });

      const joinRide = () => {
        socket?.emit(
          "ride:join",
          { bookingId },
          (resp: { ok: boolean; snapshot?: LiveRideTrackingDto; message?: string }) => {
            if (!active) return;
            if (resp.ok && resp.snapshot) {
              setTracking(resp.snapshot);
            } else if (!resp.ok && resp.message) {
              setError(resp.message);
            }
          },
        );
      };

      socket.on("connect", () => {
        if (!active) return;
        setConnectionState("connected");
        joinRide();
      });
      socket.on("disconnect", () => {
        if (!active) return;
        setConnectionState("disconnected");
      });
      socket.io.on("reconnect_attempt", () => {
        if (!active) return;
        setConnectionState("reconnecting");
      });
      socket.on("ride:location", (snapshot: LiveRideTrackingDto) => {
        if (!active) return;
        setTracking(snapshot);
      });
      socket.on("ride:status", () => {
        if (!active) return;
        void loadSnapshot();
        onStatusEvent?.();
      });
      socket.on("ride:tracking_stopped", () => {
        if (!active) return;
        setTracking((prev) => (prev ? { ...prev, trackingActive: false, lastLocation: null } : prev));
        setNotice("Live GPS tracking has stopped automatically.");
      });
      socket.on("notification:new", (notif: NotificationLogDto) => {
        if (!active) return;
        setNotifications((prev) => [notif, ...prev].slice(0, 5));
      });
    }

    void connectSocket();
    return () => {
      active = false;
      if (socket) {
        socket.emit("ride:leave", { bookingId });
        socket.disconnect();
      }
    };
  }, [bookingId, getToken, loadSnapshot, onStatusEvent]);

  async function requestNotificationPermission() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifPermission("unsupported");
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
    if (perm === "granted") {
      setNotice("Browser notifications enabled for this session. Configure FCM keys for background push.");
    }
  }

  async function handleCreateShareLink() {
    setBusy("share");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; shareLink: TripShareLinkDto }>(
        `/safety/rides/${encodeURIComponent(bookingId)}/share-links`,
        {
          method: "POST",
          token,
          body: JSON.stringify({
            expiresInMinutes: 120,
            recipientLabel: recipientLabel.trim() || undefined,
          }),
        },
      );
      if (res.shareLink.shareUrl) {
        const full = `${window.location.origin}${res.shareLink.shareUrl}`;
        setLatestShareUrl(full);
        setNotice("Time-limited live share link created (expires in 2 hours).");
      }
      setRecipientLabel("");
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create share link.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRevokeLink(linkId: string) {
    setBusy(linkId);
    setError(null);
    try {
      const token = await getToken();
      await apiFetch(`/safety/share-links/${encodeURIComponent(linkId)}`, {
        method: "DELETE",
        token,
      });
      setNotice("Share link revoked immediately.");
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke share link.");
    } finally {
      setBusy(null);
    }
  }

  async function handleTriggerSos(trustedShared: boolean) {
    setBusy("sos");
    setError(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; alert: SafetySosAlertDto }>("/safety/sos", {
        method: "POST",
        token,
        body: JSON.stringify({
          rideBookingId: bookingId,
          latitude: tracking?.lastLocation?.latitude,
          longitude: tracking?.lastLocation?.longitude,
          notes:
            sosNotes.trim() || "Passenger pressed SOS emergency assistance during AeroPool ride.",
          trustedContactShared: trustedShared,
        }),
      });
      setSosAlert(res.alert);
      setSosNotes("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to log SOS alert.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitFeedback() {
    setBusy("feedback");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(`/safety/rides/${encodeURIComponent(bookingId)}/feedback`, {
        method: "POST",
        token,
        body: JSON.stringify({
          rating,
          safetyCategory,
          comment: feedbackComment.trim() || undefined,
        }),
      });
      setNotice("Thank you — your rating/safety report has been recorded.");
      setFeedbackComment("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit feedback.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
          <Radio className="h-3.5 w-3.5 text-primary" />
          Live Ride Tracking & Safety
          <Badge variant={connectionState === "connected" ? "default" : "outline"}>
            {connectionState.toUpperCase()}
          </Badge>
          {tracking?.isGpsStale && tracking.trackingActive && (
            <Badge variant="secondary" className="bg-amber-100 text-amber-900">
              Stale GPS ({tracking.gpsAgeSeconds ?? "?"}s ago)
            </Badge>
          )}
          {tracking?.estimatedEtaMinutes !== null && tracking?.trackingActive && (
            <Badge variant="outline">ETA ~{tracking.estimatedEtaMinutes} min</Badge>
          )}
        </div>
        <Button size="sm" variant="destructive" onClick={() => setSosOpen((v) => !v)}>
          <AlertTriangle className="mr-1 h-3.5 w-3.5" />
          Emergency SOS
        </Button>
      </div>

      {error && <p className="rounded border border-red-300 bg-red-50 p-2 text-red-800">{error}</p>}
      {notice && <p className="rounded border border-sky-200 bg-sky-50 p-2 text-sky-900">{notice}</p>}

      {sosOpen && (
        <div className="space-y-2 rounded-md border border-red-300 bg-red-50 p-3 text-red-950">
          <p className="font-semibold">Emergency Calling (Direct Dial — Manual Action Required)</p>
          <p className="text-[11px]">
            AeroPool does <strong>not</strong> automatically place emergency calls. Tap a number
            below to dial directly from your device.
          </p>
          <div className="flex flex-wrap gap-2">
            {EMERGENCY_CONTACTS_INDIA.map((c) => (
              <a
                key={c.number}
                href={`tel:${c.number}`}
                className="inline-flex items-center gap-1 rounded bg-red-700 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-red-800"
              >
                <PhoneCall className="h-3 w-3" />
                {c.label}: {c.number}
              </a>
            ))}
          </div>
          <Input
            placeholder="Describe the issue for AeroPool operations..."
            value={sosNotes}
            onChange={(e) => setSosNotes(e.target.value)}
            className="bg-white text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="destructive"
              disabled={busy === "sos"}
              onClick={() => void handleTriggerSos(false)}
            >
              Log SOS Alert to AeroPool Ops
            </Button>
            {latestShareUrl && (
              <a
                href={`sms:?body=${encodeURIComponent(`AeroPool live trip tracking: ${latestShareUrl}`)}`}
                className="inline-flex items-center rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-900 hover:bg-red-100"
              >
                Share Link with Trusted Contact
              </a>
            )}
          </div>
          {sosAlert && (
            <p className="rounded bg-white/80 p-2 text-[11px] font-medium text-red-900">
              {sosAlert.emergencyDisclaimer}
            </p>
          )}
        </div>
      )}

      {tracking && (
        <>
          <LiveRideMap
            terminalCode={tracking.pickupTerminal}
            liveLocation={tracking.lastLocation}
            isGpsStale={tracking.isGpsStale}
            trackingActive={tracking.trackingActive}
            estimatedEtaMinutes={tracking.estimatedEtaMinutes}
          />
          <p className="text-[11px] text-muted-foreground">{tracking.backgroundGpsNotice}</p>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded border bg-white p-2.5 space-y-1">
              <p className="font-semibold flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                Driver & Vehicle Verification
              </p>
              {tracking.driverDisplayName ? (
                <>
                  <p>
                    {tracking.driverDisplayName} •{" "}
                    <strong className={tracking.driverVerified ? "text-emerald-700" : "text-amber-700"}>
                      {tracking.driverVerified ? "VERIFIED" : "UNVERIFIED"}
                    </strong>
                  </p>
                  <p className="text-muted-foreground">
                    {tracking.vehicleMakeModel ?? tracking.vehicleLabel} (
                    {tracking.vehiclePlateNumber ?? "Pending"})
                    {tracking.driverPhoneMasked ? ` • ${tracking.driverPhoneMasked}` : ""}
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">Awaiting driver assignment.</p>
              )}
            </div>

            <div className="rounded border bg-white p-2.5 space-y-1">
              <p className="font-semibold">Passenger Boarding & Drop-Off Progress</p>
              {tracking.passengers.map((p) => (
                <div key={`${p.dropOffOrder}-${p.displayName}`} className="flex items-center justify-between gap-2 text-[11px]">
                  <span>
                    #{p.dropOffOrder} {p.displayName} ({p.generalArea})
                    {p.isCurrentUser ? " [You]" : ""}
                  </span>
                  <span className="flex items-center gap-1 font-medium text-emerald-700">
                    {p.droppedOffAt ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" /> Dropped
                      </>
                    ) : p.boardedAt ? (
                      "Boarded"
                    ) : (
                      "Pending"
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <div className="rounded border bg-white p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold flex items-center gap-1">
            <Link2 className="h-3.5 w-3.5 text-primary" />
            Time-Limited Live Trip Share Link
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Recipient label (e.g. Family)"
              value={recipientLabel}
              onChange={(e) => setRecipientLabel(e.target.value)}
              className="h-8 w-44 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={busy === "share"}
              onClick={() => void handleCreateShareLink()}
            >
              Create 2h Share Link
            </Button>
          </div>
        </div>
        {latestShareUrl && (
          <p className="rounded bg-emerald-50 p-2 text-[11px] break-all">
            Share URL: <a href={latestShareUrl} className="underline">{latestShareUrl}</a>
          </p>
        )}
        {shareLinks.length > 0 && (
          <div className="space-y-1">
            {shareLinks.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  {l.recipientLabel ?? "Trusted Contact"} • Expires{" "}
                  {new Date(l.expiresAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                  {l.revokedAt ? " (Revoked)" : ""}
                </span>
                {!l.revokedAt && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-red-700"
                    disabled={busy === l.id}
                    onClick={() => void handleRevokeLink(l.id)}
                  >
                    <Trash2 className="h-3 w-3 mr-1" />
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded border bg-white p-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold flex items-center gap-1">
            <Bell className="h-3.5 w-3.5 text-primary" />
            Notifications ({notifPermission === "unsupported" ? "Unavailable in browser" : notifPermission})
          </p>
          {notifPermission !== "granted" && notifPermission !== "unsupported" && (
            <Button size="sm" variant="outline" onClick={() => void requestNotificationPermission()}>
              Enable Alerts
            </Button>
          )}
        </div>
        {notifications.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Real-time alerts for matches, arrivals, delays, and completion will appear here.
          </p>
        ) : (
          <ul className="space-y-1 text-[11px]">
            {notifications.map((n) => (
              <li key={n.id} className="flex justify-between gap-2">
                <span>
                  <strong>{n.title}:</strong> {n.body}
                </span>
                <span className="shrink-0 text-muted-foreground">{n.deliveryStatus}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {(bookingStatus === "COMPLETED" || bookingStatus === "CANCELLED") && (
        <div className="rounded border bg-white p-2.5 space-y-2">
          <p className="font-semibold flex items-center gap-1">
            <Star className="h-3.5 w-3.5 text-amber-500" />
            Rate Ride or Report Safety Concern
          </p>
          <div className="flex flex-wrap gap-2">
            <select
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
              className="h-8 rounded border px-2 text-xs"
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} Star{n > 1 ? "s" : ""}
                </option>
              ))}
            </select>
            <select
              value={safetyCategory}
              onChange={(e) => setSafetyCategory(e.target.value as SafetyIncidentCategory)}
              className="h-8 rounded border px-2 text-xs"
            >
              {SAFETY_INCIDENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <Input
              placeholder="Optional comment..."
              value={feedbackComment}
              onChange={(e) => setFeedbackComment(e.target.value)}
              className="h-8 flex-1 min-w-[160px] text-xs"
            />
            <Button
              size="sm"
              disabled={busy === "feedback"}
              onClick={() => void handleSubmitFeedback()}
            >
              Submit
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

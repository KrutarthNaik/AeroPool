"use client";

import type {
  AdminEmergencyAction,
  AdminEmergencyIncidentDetailDto,
  AdminSafetyControlCenterDto,
  EmergencyLocationPointDto,
} from "@aeropool/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { AdminEmergencyMap } from "@/components/maps/admin-emergency-map";
import { MetricTile, StateBanner } from "@/components/ui/aero-primitives";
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
import { registerAuthenticatedSocket } from "@/lib/auth-session-cleanup";
import { webEnv } from "@/lib/env";

type QueueFilter = "active" | "unack" | "multi" | "investigating" | "resolved";

export function AdminAeroShieldPanel() {
  const { getToken, userId } = useSupabaseAuth();
  const [data, setData] = useState<AdminSafetyControlCenterDto | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("active");
  const [selectedDetail, setSelectedDetail] = useState<AdminEmergencyIncidentDetailDto | null>(
    null,
  );
  const [commandConnected, setCommandConnected] = useState(false);
  const [liveResponders, setLiveResponders] = useState<number>(0);
  const [actionNote, setActionNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCenter = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const res = await apiFetch<AdminSafetyControlCenterDto>(
        "/admin/aeroshield/control-center",
        { token },
      );
      setData(res);
      setLiveResponders(res.onlineRespondersCount ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load AeroShield Command Center.");
    }
  }, [getToken]);

  const openIncidentDetail = useCallback(
    async (incidentId: string) => {
      setBusy(`detail-${incidentId}`);
      setError(null);
      try {
        const token = await getToken();
        const res = await apiFetch<{ success: true; detail: AdminEmergencyIncidentDetailDto }>(
          `/admin/aeroshield/incidents/${encodeURIComponent(incidentId)}/detail`,
          { token },
        );
        setSelectedDetail(res.detail);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load incident dossier.");
      } finally {
        setBusy(null);
      }
    },
    [getToken],
  );

  useEffect(() => {
    void loadCenter();
  }, [loadCenter]);

  // Real-time Socket.IO connection to dedicated admin:command room with reconnect sync.
  useEffect(() => {
    let active = true;
    let socket: Socket | null = null;
    let unregister: (() => void) | null = null;

    async function connect() {
      const token = await getToken();
      if (!active || !token) return;
      const wsOrigin = webEnv.wsUrl || window.location.origin;
      socket = io(wsOrigin, {
        auth: { token },
        transports: ["websocket", "polling"],
        reconnection: true,
      });
      unregister = registerAuthenticatedSocket(socket);

      socket.on("connect", () => {
        if (!active) return;
        setCommandConnected(true);
        socket?.emit(
          "admin:command:sync",
          (resp: { ok: boolean; onlineRespondersCount?: number }) => {
            if (active && resp.ok && typeof resp.onlineRespondersCount === "number") {
              setLiveResponders(resp.onlineRespondersCount);
            }
          },
        );
        void loadCenter();
      });
      socket.on("disconnect", () => {
        if (active) setCommandConnected(false);
      });
      socket.on("admin:sos_alert", () => {
        if (!active) return;
        void loadCenter();
      });
      socket.on("admin:sos_escalated", () => {
        if (!active) return;
        void loadCenter();
      });
      socket.on(
        "admin:emergency_location",
        (payload: { incidentId: string; point: EmergencyLocationPointDto }) => {
          if (!active) return;
          setSelectedDetail((prev) => {
            if (!prev || prev.id !== payload.incidentId) return prev;
            const key = payload.point.source === "PASSENGER" ? "passengerTrack" : "cabTrack";
            const track = prev[key];
            return {
              ...prev,
              [key]: {
                ...track,
                latest: payload.point,
                isStale: false,
                ageSeconds: 0,
                history: [...track.history, payload.point].slice(-250),
              },
            };
          });
        },
      );
    }

    void connect();
    return () => {
      active = false;
      unregister?.();
      socket?.disconnect();
    };
  }, [getToken, userId, loadCenter]);

  async function runCommandAction(incidentId: string, action: AdminEmergencyAction, label: string) {
    setBusy(`cmd-${action}`);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; detail: AdminEmergencyIncidentDetailDto }>(
        `/admin/aeroshield/incidents/${encodeURIComponent(incidentId)}/actions`,
        {
          method: "POST",
          token,
          body: JSON.stringify({
            action,
            note: actionNote.trim() || undefined,
          }),
        },
      );
      setSelectedDetail(res.detail);
      setActionNote("");
      setNotice(`${label} recorded in immutable timeline & audit log.`);
      await loadCenter();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Command action failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runEscalationSweep() {
    setBusy("escalate-sweep");
    setError(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; escalatedCount: number }>(
        "/admin/aeroshield/escalations/run",
        { method: "POST", token },
      );
      setNotice(`Escalation sweep completed (${res.escalatedCount} SOS escalated).`);
      await loadCenter();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Escalation sweep failed.");
    } finally {
      setBusy(null);
    }
  }

  async function mutate(key: string, path: string, body: unknown, okMsg: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(path, {
        method: path.includes("/refund-review") ? "POST" : "PATCH",
        token,
        body: JSON.stringify(body),
      });
      setNotice(okMsg);
      await loadCenter();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(null);
    }
  }

  const filteredIncidents = (data?.incidents ?? []).filter((inc) => {
    if (queueFilter === "unack") {
      return (
        inc.status === "OPEN" &&
        ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"].includes(inc.incidentType)
      );
    }
    if (queueFilter === "multi") return inc.correlatedIncidentCount >= 2;
    if (queueFilter === "investigating") return inc.status === "INVESTIGATING";
    if (queueFilter === "resolved") return inc.status === "RESOLVED";
    return inc.status !== "RESOLVED";
  });

  return (
    <Card className="border-slate-200/90 shadow-aero">
      <CardHeader className="border-b border-slate-100 bg-[#F0FDFA]/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <CardTitle className="flex items-center gap-2 text-[#0F172A]">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0D9488] text-white">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </span>
              AeroShield 2.0 Emergency Command Center
            </CardTitle>
            <CardDescription className="text-[#475569]">
              Real-time SOS triage, independent passenger &amp; cab GPS map, escalation timelines,
              human-reviewed eligibility, companions, safety refunds, and appeals.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={commandConnected ? "emerald" : "warning"}>
              <Radio className="h-3 w-3" aria-hidden="true" />
              {commandConnected ? `Live (${liveResponders} online)` : "Reconnecting..."}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              disabled={busy === "escalate-sweep"}
              onClick={() => void runEscalationSweep()}
            >
              Run Escalation Check
            </Button>
            <Button size="sm" variant="outline" onClick={() => void loadCenter()}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 pt-5 text-xs">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}

        {data && (
          <>
            <div
              className={
                data.responderAvailability.humanResponderAvailable
                  ? "rounded-xl border border-emerald-200 bg-[#ECFDF5] p-3 text-[#15803D]"
                  : "rounded-xl border border-amber-200 bg-[#FFFBEB] p-3 text-[#92400E]"
              }
            >
              <strong>
                Staffed Responder Status:{" "}
                {data.responderAvailability.humanResponderAvailable
                  ? "ON DUTY"
                  : "NOT 24/7 MONITORED"}
              </strong>{" "}
              — {data.responderAvailability.hoursNote}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              <MetricTile label="Unack SOS" value={data.analytics.unacknowledgedSosCount} tone="navy" />
              <MetricTile label="Multi-Pax SOS" value={data.analytics.multiPassengerSosRides} tone="sky" />
              <MetricTile label="Investigating" value={data.analytics.investigatingIncidents} />
              <MetricTile label="Stale GPS" value={data.analytics.staleGpsActiveRides} />
              <MetricTile label="Safety Disputes" value={data.analytics.safetyPaymentDisputesCount} />
              <MetricTile
                label="Avg Resolve"
                value={
                  data.analytics.avgResolveMinutes !== null
                    ? `${data.analytics.avgResolveMinutes}m`
                    : "—"
                }
                icon={<Clock className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />}
                tone="emerald"
              />
            </div>

            {/* Queue Filter Tabs */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["active", "All Active"],
                  ["unack", "Unacknowledged SOS"],
                  ["multi", "Multi-Passenger SOS"],
                  ["investigating", "Investigating"],
                  ["resolved", "Resolved"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQueueFilter(key)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    queueFilter === key
                      ? "border-[#0B1426] bg-[#0B1426] text-white"
                      : "border-slate-200 bg-white text-[#475569] hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Selected Incident Dossier & Dual-Track Live Map */}
            {selectedDetail && (
              <div className="space-y-4 rounded-2xl border-2 border-[#0D9488]/40 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="danger">{selectedDetail.severity}</Badge>
                      <Badge variant="outline">{selectedDetail.status}</Badge>
                      <Badge variant="sky">{selectedDetail.deliveryState}</Badge>
                      {selectedDetail.isSilent && <Badge variant="default">SILENT SOS</Badge>}
                      {selectedDetail.correlatedPassengerCount >= 2 && (
                        <Badge variant="warning">
                          {selectedDetail.correlatedPassengerCount}x MULTI-PASSENGER SOS
                        </Badge>
                      )}
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0F172A]">
                      Incident #{selectedDetail.id.slice(-8)} —{" "}
                      {selectedDetail.incidentType.replace(/_/g, " ")}
                    </h3>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setSelectedDetail(null)}>
                    Close Dossier
                  </Button>
                </div>

                {selectedDetail.multiPassengerReviewNote && (
                  <StateBanner
                    kind="warning"
                    title="Multiple Passenger SOS Correlation"
                    message={selectedDetail.multiPassengerReviewNote}
                  />
                )}

                {selectedDetail.dossier && (
                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
                      <p className="font-semibold text-[#0F172A]">Passenger Details</p>
                      <p>{selectedDetail.dossier.passenger.fullName ?? "—"}</p>
                      <p className="text-[#475569]">
                        Phone: {selectedDetail.dossier.passenger.verifiedPhone ?? "—"}
                      </p>
                      <p className="text-[#475569]">
                        KYC: {selectedDetail.dossier.passenger.verificationStatus}
                      </p>
                      <p className="text-[#475569]">
                        Drop-off: {selectedDetail.dossier.passenger.individualDestination ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
                      <p className="font-semibold text-[#0F172A]">Driver &amp; Vehicle</p>
                      {selectedDetail.dossier.driver && selectedDetail.dossier.vehicle ? (
                        <>
                          <p>
                            {selectedDetail.dossier.driver.fullName ?? "—"} (
                            {selectedDetail.dossier.driver.verificationStatus})
                          </p>
                          <p className="text-[#475569]">
                            Phone: {selectedDetail.dossier.driver.verifiedPhone ?? "—"}
                          </p>
                          <p className="font-mono font-semibold text-[#0F172A]">
                            {selectedDetail.dossier.vehicle.registrationNumber}
                          </p>
                          <p className="text-[#475569]">
                            {selectedDetail.dossier.vehicle.makeModel}
                            {selectedDetail.dossier.vehicle.color
                              ? ` • Colour: ${selectedDetail.dossier.vehicle.color}`
                              : ""}
                          </p>
                        </>
                      ) : (
                        <p className="text-[#64748B]">No assigned driver/vehicle recorded.</p>
                      )}
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
                      <p className="font-semibold text-[#0F172A]">Authorized Manifest</p>
                      {selectedDetail.dossier.journey ? (
                        selectedDetail.dossier.journey.authorizedManifest.map((m) => (
                          <p key={m.userId} className="text-[#475569]">
                            #{m.dropOffOrder} {m.maskedFirstName} ({m.verificationStatus},{" "}
                            {m.seatCount} seat)
                          </p>
                        ))
                      ) : (
                        <p className="text-[#64748B]">No active journey linked.</p>
                      )}
                    </div>
                  </div>
                )}

                <AdminEmergencyMap
                  passengerTrack={selectedDetail.passengerTrack}
                  cabTrack={selectedDetail.cabTrack}
                  sosActivationLocation={selectedDetail.sosActivationLocation}
                  approvedRoutePoints={selectedDetail.dossier?.journey?.approvedRoutePoints}
                />

                {/* Admin Command Actions */}
                <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                  <Input
                    placeholder="Responder note / contact log / escalation reason..."
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                    className="text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="teal"
                      disabled={busy !== null}
                      onClick={() => void runCommandAction(selectedDetail.id, "ACKNOWLEDGE", "Acknowledge")}
                    >
                      Acknowledge SOS
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() => void runCommandAction(selectedDetail.id, "ASSIGN_RESPONDER", "Assign Responder")}
                    >
                      Assign to Me
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() =>
                        void runCommandAction(
                          selectedDetail.id,
                          "MARK_CONTACTED_PASSENGER",
                          "Passenger Contact Logged",
                        )
                      }
                    >
                      Contacted Passenger
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() =>
                        void runCommandAction(
                          selectedDetail.id,
                          "NOTIFY_TRUSTED_CONTACTS",
                          "Trusted Contacts Notified",
                        )
                      }
                    >
                      Notify Guardians
                    </Button>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={busy !== null}
                      onClick={() =>
                        void runCommandAction(
                          selectedDetail.id,
                          "COORDINATE_EMERGENCY_ASSISTANCE",
                          "Coordinating Assistance",
                        )
                      }
                    >
                      Coordinate Assistance
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy !== null}
                      onClick={() =>
                        void runCommandAction(selectedDetail.id, "ESCALATE", "Escalation")
                      }
                    >
                      Escalate
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() =>
                        void runCommandAction(
                          selectedDetail.id,
                          "ADD_INVESTIGATION_NOTE",
                          "Investigation Note",
                        )
                      }
                    >
                      Save Note
                    </Button>
                    <Button
                      size="sm"
                      variant="emerald"
                      disabled={busy !== null}
                      onClick={() =>
                        void runCommandAction(selectedDetail.id, "RESOLVE", "Resolution")
                      }
                    >
                      Resolve Incident
                    </Button>
                  </div>
                </div>

                {/* Immutable Emergency Timeline */}
                <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3">
                  <p className="font-semibold text-[#0F172A]">
                    Immutable Emergency &amp; Escalation Timeline ({selectedDetail.escalationHistory.length})
                  </p>
                  <ul className="max-h-48 space-y-1 overflow-auto text-[11px] text-[#475569]">
                    {selectedDetail.escalationHistory.map((h, i) => (
                      <li key={`${h.at}-${i}`} className="border-b border-slate-100 pb-1 last:border-b-0">
                        <strong className="text-[#0F172A]">{h.actorRole}</strong> ({new Date(h.at).toLocaleString("en-IN")}): {h.note}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Incident Queue */}
            <div className="space-y-2">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0F172A]">
                <AlertTriangle className="h-4 w-4 text-[#DC2626]" aria-hidden="true" />
                Safety Incident Queue ({filteredIncidents.length})
              </h3>
              {filteredIncidents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 p-3 text-[#64748B]">
                  No incidents match this filter.
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredIncidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3.5"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={inc.severity === "CRITICAL" ? "danger" : "warning"}>
                            {inc.severity}
                          </Badge>
                          <Badge variant="outline">{inc.status}</Badge>
                          {inc.isSilent && <Badge variant="default">SILENT</Badge>}
                          {inc.correlatedIncidentCount >= 2 && (
                            <Badge variant="warning">MULTI-SOS ({inc.correlatedIncidentCount})</Badge>
                          )}
                          {inc.escalationLevel > 0 && (
                            <Badge variant="danger">L{inc.escalationLevel}</Badge>
                          )}
                          {inc.gpsStale && <Badge variant="warning">STALE GPS</Badge>}
                          <span className="font-semibold text-[#0F172A]">
                            {inc.incidentType.replace(/_/g, " ")}
                          </span>
                        </div>
                        <p className="truncate text-[#475569]">{inc.notes}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {new Date(inc.createdAt).toLocaleString("en-IN")} • Auto-called 112:{" "}
                          <strong>{inc.emergencyServicesAutoContacted ? "Yes" : "No"}</strong>
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          disabled={busy === `detail-${inc.id}`}
                          onClick={() => void openIncidentDetail(inc.id)}
                        >
                          <ShieldAlert className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          Open Command Dossier
                        </Button>
                        {inc.safetyRefundStatus === "PENDING_REVIEW" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void mutate(
                                `ref-${inc.id}`,
                                `/admin/aeroshield/incidents/${encodeURIComponent(inc.id)}/refund-review`,
                                { decision: "APPROVED_FULL", notes: "Approved full safety refund" },
                                "Safety refund approved.",
                              )
                            }
                          >
                            Approve Refund
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Gender Eligibility & Companion Queues */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h3 className="flex items-center gap-1.5 font-display font-bold text-[#0F172A]">
                  <Users className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
                  Women&apos;s Safety Eligibility ({data.genderEligibilityRequests.length})
                </h3>
                {data.genderEligibilityRequests.length === 0 ? (
                  <p className="text-[11px] text-[#64748B]">No pending requests.</p>
                ) : (
                  data.genderEligibilityRequests.map((req) => (
                    <div
                      key={req.userId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
                    >
                      <span className="font-semibold text-[#0F172A]">
                        {req.maskedFirstName} ({req.role})
                      </span>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          onClick={() =>
                            void mutate(
                              `ge-${req.userId}`,
                              `/admin/aeroshield/gender-eligibility/${encodeURIComponent(req.userId)}`,
                              { status: "VERIFIED_WOMAN", notes: "Verified via human review" },
                              "Marked VERIFIED_WOMAN.",
                            )
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void mutate(
                              `ge-${req.userId}`,
                              `/admin/aeroshield/gender-eligibility/${encodeURIComponent(req.userId)}`,
                              { status: "REJECTED", notes: "Eligibility could not be confirmed" },
                              "Marked REJECTED.",
                            )
                          }
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h3 className="flex items-center gap-1.5 font-display font-bold text-[#0F172A]">
                  <CheckCircle2 className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
                  Pending Companions ({data.pendingCompanions.length})
                </h3>
                {data.pendingCompanions.length === 0 ? (
                  <p className="text-[11px] text-[#64748B]">No pending companions.</p>
                ) : (
                  data.pendingCompanions.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
                    >
                      <span className="font-semibold text-[#0F172A]">
                        {c.maskedName} {c.isAdult ? "(Adult)" : "(Minor)"}
                      </span>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          onClick={() =>
                            void mutate(
                              `cp-${c.id}`,
                              `/admin/aeroshield/companions/${encodeURIComponent(c.id)}`,
                              { status: "VERIFIED" },
                              "Companion verified.",
                            )
                          }
                        >
                          Verify
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void mutate(
                              `cp-${c.id}`,
                              `/admin/aeroshield/companions/${encodeURIComponent(c.id)}`,
                              { status: "REJECTED", rejectionReason: "Could not verify document" },
                              "Companion rejected.",
                            )
                          }
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

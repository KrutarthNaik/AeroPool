"use client";

import type { AdminSafetyControlCenterDto } from "@aeropool/shared";
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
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

export function AdminAeroShieldPanel() {
  const { getToken } = useSupabaseAuth();
  const [data, setData] = useState<AdminSafetyControlCenterDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  const loadCenter = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const res = await apiFetch<AdminSafetyControlCenterDto>(
        "/admin/aeroshield/control-center",
        { token },
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load AeroShield Control Center.");
    }
  }, [getToken]);

  useEffect(() => {
    void loadCenter();
  }, [loadCenter]);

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

  return (
    <Card className="border-slate-200/90 shadow-aero">
      <CardHeader className="border-b border-slate-100 bg-[#F0FDFA]/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-[#0F172A]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0D9488] text-white">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            AeroShield Safety Control Center
          </CardTitle>
          <Button size="sm" variant="outline" onClick={() => void loadCenter()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        </div>
        <CardDescription className="text-[#475569]">
          Priority incident queues, escalation history, stale GPS / overdue check-in monitoring,
          human-reviewed eligibility, companion verification, safety refunds, and appeals.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 pt-5 text-xs">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}

        {data && (
          <>
            <div
              className={
                data.responderAvailability.humanResponderAvailable
                  ? "rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-emerald-900"
                  : "rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900"
              }
            >
              <strong>
                Human Responder Status:{" "}
                {data.responderAvailability.humanResponderAvailable
                  ? "ON DUTY"
                  : "NOT CURRENTLY ON DUTY (24/7 monitoring NOT operational)"}
              </strong>{" "}
              — {data.responderAvailability.hoursNote}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              <MetricTile label="Open" value={data.analytics.openIncidents} tone="navy" />
              <MetricTile label="Investigating" value={data.analytics.investigatingIncidents} tone="sky" />
              <MetricTile label="Critical Open" value={data.analytics.criticalOpenCount} />
              <MetricTile label="Stale GPS Rides" value={data.analytics.staleGpsActiveRides} />
              <MetricTile label="Overdue Check-Ins" value={data.analytics.overdueCheckIns} />
              <MetricTile
                label="Avg Resolve"
                value={
                  data.analytics.avgResolveMinutes !== null
                    ? `${data.analytics.avgResolveMinutes}m`
                    : "—"
                }
                icon={<Clock className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />}
                tone="emerald"
              />
            </div>

            {/* Priority Incident Queue */}
            <div className="space-y-2">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1426]">
                <AlertTriangle className="h-4 w-4 text-rose-600" aria-hidden="true" />
                Confidential Safety Incident Queue ({data.incidents.length})
              </h3>
              {data.incidents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 p-3 text-slate-500">
                  No AeroShield incidents in queue.
                </p>
              ) : (
                <div className="space-y-2">
                  {data.incidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={inc.severity === "CRITICAL" ? "danger" : "warning"}>
                            {inc.severity}
                          </Badge>
                          <Badge variant="outline">{inc.status}</Badge>
                          <span className="font-semibold text-[#0B1426]">
                            {inc.incidentType.replace(/_/g, " ")}
                          </span>
                          {inc.gpsStale && <Badge variant="warning">GPS STALE</Badge>}
                          {inc.hasOverdueCheckIn && <Badge variant="danger">OVERDUE CHECK-IN</Badge>}
                          {inc.safetyRefundStatus && (
                            <Badge variant="sky">Refund: {inc.safetyRefundStatus}</Badge>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {new Date(inc.createdAt).toLocaleString("en-IN")}
                        </span>
                      </div>
                      <p className="text-slate-700">{inc.notes}</p>
                      <p className="text-[11px] text-slate-500">
                        Reporter: {inc.reporterRole} • Subject: {inc.subjectType ?? "—"} • Booking:{" "}
                        {inc.rideBookingId ? inc.rideBookingId.slice(-8) : "—"} • Auto-called 112:{" "}
                        <strong>{inc.emergencyServicesAutoContacted ? "Yes" : "No"}</strong>
                      </p>
                      {inc.escalationHistory.length > 0 && (
                        <div className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
                          Latest audit: {inc.escalationHistory[inc.escalationHistory.length - 1]?.note} (
                          {inc.escalationHistory.length} entries)
                        </div>
                      )}
                      {inc.status !== "RESOLVED" && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Input
                            placeholder="Escalation / resolution note..."
                            value={noteDrafts[inc.id] ?? ""}
                            onChange={(e) =>
                              setNoteDrafts((p) => ({ ...p, [inc.id]: e.target.value }))
                            }
                            className="h-8 max-w-xs text-xs"
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `inc-${inc.id}`}
                            onClick={() =>
                              void mutate(
                                `inc-${inc.id}`,
                                `/admin/aeroshield/incidents/${encodeURIComponent(inc.id)}`,
                                {
                                  status: "INVESTIGATING",
                                  escalationNote: noteDrafts[inc.id] || "Assigned for human investigation",
                                },
                                "Incident moved to INVESTIGATING.",
                              )
                            }
                          >
                            Investigate
                          </Button>
                          <Button
                            size="sm"
                            variant="teal"
                            disabled={busy === `inc-${inc.id}`}
                            onClick={() =>
                              void mutate(
                                `inc-${inc.id}`,
                                `/admin/aeroshield/incidents/${encodeURIComponent(inc.id)}`,
                                {
                                  status: "RESOLVED",
                                  escalationNote: noteDrafts[inc.id] || "Reviewed and resolved",
                                },
                                "Incident resolved.",
                              )
                            }
                          >
                            Resolve
                          </Button>
                          {inc.safetyRefundStatus === "PENDING_REVIEW" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy === `ref-${inc.id}`}
                              onClick={() =>
                                void mutate(
                                  `ref-${inc.id}`,
                                  `/admin/aeroshield/incidents/${encodeURIComponent(inc.id)}/refund-review`,
                                  {
                                    decision: "APPROVED_FULL",
                                    notes: noteDrafts[inc.id] || "Approved full safety refund after review",
                                  },
                                  "Safety refund approved & triggered.",
                                )
                              }
                            >
                              Approve Safety Refund
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Gender Eligibility & Companion Queues */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h3 className="flex items-center gap-1.5 font-display font-bold text-[#0B1426]">
                  <Users className="h-4 w-4 text-[#00897B]" aria-hidden="true" />
                  Women&apos;s Safety Eligibility Requests ({data.genderEligibilityRequests.length})
                </h3>
                {data.genderEligibilityRequests.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No pending requests.</p>
                ) : (
                  data.genderEligibilityRequests.map((req) => (
                    <div
                      key={req.userId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 border border-slate-200"
                    >
                      <div>
                        <p className="font-semibold text-[#0B1426]">
                          {req.maskedFirstName} ({req.role})
                        </p>
                        {req.notes && <p className="text-[11px] text-slate-500">{req.notes}</p>}
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          disabled={busy === `ge-${req.userId}`}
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
                          disabled={busy === `ge-${req.userId}`}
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
                <h3 className="flex items-center gap-1.5 font-display font-bold text-[#0B1426]">
                  <CheckCircle2 className="h-4 w-4 text-[#00897B]" aria-hidden="true" />
                  Pending Companion Verifications ({data.pendingCompanions.length})
                </h3>
                {data.pendingCompanions.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No pending companions.</p>
                ) : (
                  data.pendingCompanions.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 border border-slate-200"
                    >
                      <div>
                        <p className="font-semibold text-[#0B1426]">
                          {c.maskedName} {c.isAdult ? "(Adult)" : "(Minor)"}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {c.documentType ?? "ID"} • {c.documentReferenceMasked ?? "—"}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          disabled={busy === `cp-${c.id}`}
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
                          disabled={busy === `cp-${c.id}`}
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

            {/* Restriction Appeals */}
            {data.appeals.length > 0 && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h3 className="font-display font-bold text-[#0B1426]">
                  Account Restriction Appeals ({data.appeals.length})
                </h3>
                {data.appeals.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 border border-slate-200"
                  >
                    <div>
                      <p className="font-semibold text-[#0B1426]">
                        {a.userMaskedEmail ?? "Account"} • <Badge variant="outline">{a.status}</Badge>
                      </p>
                      <p className="text-[11px] text-slate-600">{a.reason}</p>
                    </div>
                    {a.status !== "APPROVED" && a.status !== "REJECTED" && (
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          onClick={() =>
                            void mutate(
                              `ap-${a.id}`,
                              `/admin/aeroshield/appeals/${encodeURIComponent(a.id)}`,
                              {
                                status: "APPROVED",
                                resolutionNotes: "Appeal approved by human reviewer",
                                reactivateAccount: true,
                              },
                              "Appeal approved and account reactivated.",
                            )
                          }
                        >
                          Approve & Reactivate
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void mutate(
                              `ap-${a.id}`,
                              `/admin/aeroshield/appeals/${encodeURIComponent(a.id)}`,
                              {
                                status: "REJECTED",
                                resolutionNotes: "Restriction upheld after human review",
                              },
                              "Appeal rejected.",
                            )
                          }
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

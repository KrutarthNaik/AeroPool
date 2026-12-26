"use client";

import {
  formatPaiseToInr,
  type AdminPaymentReconciliationDto,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { AlertTriangle, RefreshCw, RotateCcw, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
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
import { apiFetch } from "@/lib/api-client";

export function AdminReconciliationPanel() {
  const { getToken } = useSupabaseAuth();
  const [data, setData] = useState<AdminPaymentReconciliationDto | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const token = await getToken();
      const res = await apiFetch<AdminPaymentReconciliationDto>(
        "/admin/payments/reconciliation",
        { token },
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load payment reconciliation.");
    }
  }, [getToken]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(key: string, path: string, init: RequestInit, message: string) {
    setBusyKey(key);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(path, { ...init, token });
      setNotice(message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Card className="overflow-hidden border-slate-200/90 shadow-aero">
      <CardHeader className="border-b border-slate-100 bg-slate-50/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-[#0B1426]">
              Razorpay Payments, Refunds & Reconciliation
            </CardTitle>
            <CardDescription>
              Gross commission and driver earnings are tracked separately in integer paise.
              Payouts stay deferred until trip completion and Route approval conditions are met.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data && (
              <>
                <Badge variant="sky">Mode: {data.providerMode.toUpperCase()}</Badge>
                <Badge variant={data.routeEnabled ? "teal" : "warning"}>
                  Route: {data.routeEnabled ? "ENABLED" : "DEFERRED"}
                </Badge>
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busyKey === "expire"}
              onClick={() =>
                void runAction(
                  "expire",
                  "/admin/payments/expire-timeouts",
                  { method: "POST" },
                  "Expired overdue payment orders and triggered eligible timeout refunds.",
                )
              }
            >
              Expire Timeouts
            </Button>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-5 text-xs">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}

        {!data ? (
          <StateBanner kind="loading" message="Loading payment reconciliation ledger..." />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <MetricTile
                label="Total Collected"
                value={formatPaiseToInr(data.summary.totalGrossCapturedPaise)}
                sublabel={`UPI: ${formatPaiseToInr(data.summary.totalUpiCapturedPaise)} • Cash: ${formatPaiseToInr(data.summary.totalCashConfirmedPaise)}`}
                tone="navy"
              />
              <MetricTile
                label="Platform Commission"
                value={formatPaiseToInr(data.summary.totalPlatformCommissionPaise)}
                sublabel={`Cash owed by drivers: ${formatPaiseToInr(data.summary.totalCashCommissionOwedPaise)}`}
                tone="sky"
              />
              <MetricTile
                label="Driver Earnings"
                value={formatPaiseToInr(data.summary.totalDriverEarningsPaise)}
                sublabel={`Settled: ${formatPaiseToInr(data.summary.totalSettledDriverPayoutsPaise)}`}
                tone="teal"
              />
              <MetricTile
                label="Unpaid Completed Rides"
                value={data.summary.unpaidCompletedMemberCount}
                sublabel={`Balance: ${formatPaiseToInr(data.summary.unpaidCompletedBalancePaise)} • Disputes: ${data.summary.openDisputeCount}`}
              />
            </div>

            {data.discrepancies.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950">
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {data.discrepancies.length} Reconciliation Discrepancy Flag(s)
                </p>
                {data.discrepancies.map((d, idx) => (
                  <p key={`${d.code}-${idx}`}>
                    <strong>
                      [{d.severity}] {d.code}
                    </strong>
                    : {d.message}
                  </p>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="font-display text-sm font-bold text-[#0B1426]">
                Completed / Dropped-Off Unpaid Rides ({data.unpaidCompletedRides.length})
              </p>
              {data.unpaidCompletedRides.length === 0 ? (
                <StateBanner kind="empty" message="No outstanding post-ride balances right now." />
              ) : (
                <div className="space-y-2">
                  {data.unpaidCompletedRides.map((u) => (
                    <div
                      key={u.bookingMemberId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={u.paymentStatus === "DISPUTED" ? "danger" : "warning"}>
                            {u.paymentStatus.replaceAll("_", " ")}
                          </Badge>
                          <Badge variant="outline">{u.preferredPaymentMethod}</Badge>
                          <span className="font-display font-bold tabular-nums text-[#0B1426]">
                            {formatPaiseToInr(u.amountDuePaise)}
                          </span>
                          <span className="text-slate-600">{u.generalArea}</span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Booking: {u.rideBookingId} • Passenger: {u.passengerName ?? "N/A"} • Driver:{" "}
                          {u.driverName ?? "Unassigned"}
                          {u.unpaidReviewStatus ? ` • Review: ${u.unpaidReviewStatus}` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyKey === `rev-${u.bookingMemberId}`}
                          onClick={() =>
                            void runAction(
                              `rev-${u.bookingMemberId}`,
                              `/admin/payments/members/${encodeURIComponent(u.bookingMemberId)}/unpaid-review`,
                              {
                                method: "PATCH",
                                body: JSON.stringify({
                                  status: "UNDER_REVIEW",
                                  notes: "Queued for fair unpaid booking review by admin.",
                                }),
                              },
                              "Marked unpaid booking member UNDER_REVIEW.",
                            )
                          }
                        >
                          Review
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyKey === `waive-${u.bookingMemberId}`}
                          onClick={() =>
                            void runAction(
                              `waive-${u.bookingMemberId}`,
                              `/admin/payments/members/${encodeURIComponent(u.bookingMemberId)}/unpaid-review`,
                              {
                                method: "PATCH",
                                body: JSON.stringify({
                                  status: "WAIVED",
                                  notes: "Fare waived after fair admin review.",
                                }),
                              },
                              "Unpaid fare waived and logged in audit history.",
                            )
                          }
                        >
                          Waive
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-display text-sm font-bold text-[#0B1426]">
                Cash Transactions ({data.cashTransactions.length})
              </p>
              {data.cashTransactions.length === 0 ? (
                <StateBanner kind="empty" message="No cash payment transactions recorded yet." />
              ) : (
                <div className="space-y-2">
                  {data.cashTransactions.map((c) => (
                    <div
                      key={c.bookingMemberId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={
                              c.paymentStatus === "PAID_CASH"
                                ? "emerald"
                                : c.paymentStatus === "DISPUTED"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {c.paymentStatus.replaceAll("_", " ")}
                          </Badge>
                          <span className="font-display font-bold tabular-nums text-[#0B1426]">
                            {formatPaiseToInr(c.amountPaise)}
                          </span>
                          <span className="text-slate-500 tabular-nums">
                            Comm owed: {formatPaiseToInr(c.platformCommissionPaise)} • Driver net:{" "}
                            {formatPaiseToInr(c.driverNetSharePaise)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Passenger: {c.passengerName ?? "N/A"} • Driver: {c.driverName ?? "N/A"}
                          {c.cashReceiptNumber ? ` • Receipt: ${c.cashReceiptNumber}` : ""}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-display text-sm font-bold text-[#0B1426]">
                Driver Commission Balances ({data.driverCommissionBalances.length})
              </p>
              {data.driverCommissionBalances.length === 0 ? (
                <StateBanner kind="empty" message="No driver commission balances yet." />
              ) : (
                <div className="space-y-2">
                  {data.driverCommissionBalances.map((b) => (
                    <div
                      key={b.driverProfileId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 tabular-nums"
                    >
                      <div>
                        <p className="font-semibold text-[#0B1426]">
                          {b.driverName ?? "Driver"} ({b.vehiclePlateNumber})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          UPI: {formatPaiseToInr(b.upiCollectedByPlatformPaise)} • Cash:{" "}
                          {formatPaiseToInr(b.cashCollectedByDriverPaise)} • Unsettled rides:{" "}
                          {b.unsettledCount}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-display font-bold text-[#0B1426]">
                          {b.netPayableToDriverPaise < 0
                            ? `Driver Owes ${formatPaiseToInr(Math.abs(b.netPayableToDriverPaise))}`
                            : `Payable ${formatPaiseToInr(b.netPayableToDriverPaise)}`}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Cash Comm: {formatPaiseToInr(b.commissionOwedByDriverPaise)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-display text-sm font-bold text-[#0B1426]">
                Recent UPI Passenger Payments
              </p>
              {data.payments.length === 0 ? (
                <StateBanner kind="empty" message="No payments recorded yet." />
              ) : (
                <div className="space-y-2">
                  {data.payments.map((p) => {
                    const refundable = p.amountPaise - p.refundedAmountPaise;
                    const canRefund =
                      (p.status === "CAPTURED" || p.status === "PARTIALLY_REFUNDED") &&
                      refundable > 0;
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant={
                                p.status === "CAPTURED"
                                  ? "emerald"
                                  : p.status === "FAILED"
                                    ? "danger"
                                    : "sky"
                              }
                            >
                              {p.status}
                            </Badge>
                            <span className="font-display font-bold tabular-nums text-[#0B1426]">
                              {formatPaiseToInr(p.amountPaise)}
                            </span>
                            <span className="text-slate-500 tabular-nums">
                              Comm: {formatPaiseToInr(p.platformCommissionPaise)} • Driver:{" "}
                              {formatPaiseToInr(p.driverPayoutSharePaise)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Order: {p.razorpayOrderId}
                            {p.receiptNumber ? ` • Receipt: ${p.receiptNumber}` : ""}
                            {p.refundedAmountPaise > 0
                              ? ` • Refunded: ${formatPaiseToInr(p.refundedAmountPaise)}`
                              : ""}
                          </p>
                        </div>
                        {canRefund && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey === p.id}
                            onClick={() =>
                              void runAction(
                                p.id,
                                `/admin/payments/${encodeURIComponent(p.id)}/refund`,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    reason: "Administrator issued full remaining refund.",
                                  }),
                                },
                                `Refund initiated for order ${p.razorpayOrderId}.`,
                              )
                            }
                          >
                            <RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            Refund {formatPaiseToInr(refundable)}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-display text-sm font-bold text-[#0B1426]">
                Driver Settlements (Razorpay Route)
              </p>
              {data.settlements.length === 0 ? (
                <StateBanner kind="empty" message="No driver settlement records yet." />
              ) : (
                <div className="space-y-2">
                  {data.settlements.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={
                              s.status === "SETTLED"
                                ? "emerald"
                                : s.status === "FAILED"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {s.status}
                          </Badge>
                          <span className="font-display font-bold tabular-nums text-[#0B1426]">
                            {s.netDriverPayablePaise < 0
                              ? `Driver Owes: ${formatPaiseToInr(Math.abs(s.netDriverPayablePaise))}`
                              : `Net Payout: ${formatPaiseToInr(s.netDriverPayablePaise)}`}
                          </span>
                          <span className="text-slate-500 tabular-nums">
                            UPI: {formatPaiseToInr(s.upiCollectedByPlatformPaise)} • Cash:{" "}
                            {formatPaiseToInr(s.cashCollectedByDriverPaise)} • Comm:{" "}
                            {formatPaiseToInr(s.platformCommissionPaise)}
                          </span>
                        </div>
                        {(s.deferralReason || s.failureReason) && (
                          <p className="text-[11px] text-amber-800">
                            {s.deferralReason ?? s.failureReason}
                          </p>
                        )}
                      </div>
                      {s.status !== "SETTLED" &&
                        (s.netDriverPayablePaise <= 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey === `comm-${s.driverAssignmentId}`}
                            onClick={() =>
                              void runAction(
                                `comm-${s.driverAssignmentId}`,
                                `/admin/payments/settlements/${encodeURIComponent(s.driverAssignmentId)}/mark-commission-settled`,
                                {
                                  method: "POST",
                                  body: JSON.stringify({
                                    notes: "Admin verified driver cash commission remittance.",
                                  }),
                                },
                                `Marked cash commission settled for assignment ${s.driverAssignmentId}.`,
                              )
                            }
                          >
                            Mark Commission Settled
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="teal"
                            disabled={busyKey === s.driverAssignmentId}
                            onClick={() =>
                              void runAction(
                                s.driverAssignmentId,
                                `/admin/payments/settlements/${encodeURIComponent(s.driverAssignmentId)}/settle`,
                                { method: "POST" },
                                `Attempted Route settlement for assignment ${s.driverAssignmentId}.`,
                              )
                            }
                          >
                            <Send className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            Settle / Retry Payout
                          </Button>
                        ))}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {data.recentPaymentAuditLogs.length > 0 && (
              <div className="space-y-2">
                <p className="font-display text-sm font-bold text-[#0B1426]">
                  Payment Audit Logs
                </p>
                <div className="space-y-1.5">
                  {data.recentPaymentAuditLogs.slice(0, 15).map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]"
                    >
                      <span>
                        <strong className="text-[#0B1426]">{log.action}</strong> ({log.entityType}:{" "}
                        {log.entityId}) {log.reason ? `— ${log.reason}` : ""}
                      </span>
                      <span className="text-slate-500">
                        {log.adminEmail ?? "admin"} • {new Date(log.createdAt).toLocaleString("en-IN")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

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
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <MetricTile
                label="Gross Captured"
                value={formatPaiseToInr(data.summary.totalGrossCapturedPaise)}
                tone="navy"
              />
              <MetricTile
                label="Platform Commission"
                value={formatPaiseToInr(data.summary.totalPlatformCommissionPaise)}
                tone="sky"
              />
              <MetricTile
                label="Driver Earnings"
                value={formatPaiseToInr(data.summary.totalDriverEarningsPaise)}
                tone="teal"
              />
              <MetricTile
                label="Total Refunded"
                value={formatPaiseToInr(data.summary.totalRefundedPaise)}
              />
              <MetricTile
                label="Settled Payouts"
                value={formatPaiseToInr(data.summary.totalSettledDriverPayoutsPaise)}
                tone="teal"
              />
              <MetricTile
                label="Deferred / Pending"
                value={formatPaiseToInr(data.summary.pendingDeferredPayoutsPaise)}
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
                Recent Passenger Payments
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
                            Payout: {formatPaiseToInr(s.driverPayoutPaise)}
                          </span>
                          <span className="text-slate-500 tabular-nums">
                            Gross: {formatPaiseToInr(s.grossBookingFarePaise)} • Comm:{" "}
                            {formatPaiseToInr(s.platformCommissionPaise)}
                          </span>
                        </div>
                        {(s.deferralReason || s.failureReason) && (
                          <p className="text-[11px] text-amber-800">
                            {s.deferralReason ?? s.failureReason}
                          </p>
                        )}
                      </div>
                      {s.status !== "SETTLED" && (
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
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

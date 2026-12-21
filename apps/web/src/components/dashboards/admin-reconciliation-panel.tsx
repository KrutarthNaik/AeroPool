"use client";

import {
  formatPaiseToInr,
  type AdminPaymentReconciliationDto,
} from "@aeropool/shared";
import { useAuth } from "@clerk/nextjs";
import { AlertTriangle, RefreshCw, RotateCcw, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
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
  const { getToken } = useAuth();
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
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Razorpay Payments, Refunds & Reconciliation</CardTitle>
            <CardDescription>
              Gross commission and driver earnings are tracked separately in integer paise.
              Payouts stay deferred until trip completion and Route approval conditions are met.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data && (
              <>
                <Badge variant="outline">Mode: {data.providerMode.toUpperCase()}</Badge>
                <Badge variant={data.routeEnabled ? "default" : "secondary"}>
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
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {error && (
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-red-800">{error}</div>
        )}
        {notice && (
          <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sky-900">{notice}</div>
        )}

        {!data ? (
          <p className="text-muted-foreground">Loading payment reconciliation...</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Gross Captured</p>
                <p className="text-sm font-semibold">
                  {formatPaiseToInr(data.summary.totalGrossCapturedPaise)}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Platform Commission</p>
                <p className="text-sm font-semibold">
                  {formatPaiseToInr(data.summary.totalPlatformCommissionPaise)}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Driver Earnings</p>
                <p className="text-sm font-semibold">
                  {formatPaiseToInr(data.summary.totalDriverEarningsPaise)}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Total Refunded</p>
                <p className="text-sm font-semibold">
                  {formatPaiseToInr(data.summary.totalRefundedPaise)}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Settled Payouts</p>
                <p className="text-sm font-semibold">
                  {formatPaiseToInr(data.summary.totalSettledDriverPayoutsPaise)}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Deferred / Pending</p>
                <p className="text-sm font-semibold">
                  {formatPaiseToInr(data.summary.pendingDeferredPayoutsPaise)}
                </p>
              </div>
            </div>

            {data.discrepancies.length > 0 && (
              <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
                <p className="flex items-center gap-1 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {data.discrepancies.length} Reconciliation Discrepancy Flag(s)
                </p>
                {data.discrepancies.map((d, idx) => (
                  <p key={`${d.code}-${idx}`}>
                    <strong>[{d.severity}] {d.code}</strong>: {d.message}
                  </p>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="font-semibold text-foreground">Recent Passenger Payments</p>
              {data.payments.length === 0 ? (
                <p className="text-muted-foreground">No payments recorded yet.</p>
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
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2.5"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline">{p.status}</Badge>
                            <span className="font-medium">{formatPaiseToInr(p.amountPaise)}</span>
                            <span className="text-muted-foreground">
                              Comm: {formatPaiseToInr(p.platformCommissionPaise)} • Driver:{" "}
                              {formatPaiseToInr(p.driverPayoutSharePaise)}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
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
                            <RotateCcw className="mr-1 h-3.5 w-3.5" />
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
              <p className="font-semibold text-foreground">Driver Settlements (Razorpay Route)</p>
              {data.settlements.length === 0 ? (
                <p className="text-muted-foreground">No driver settlement records yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.settlements.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2.5"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={s.status === "SETTLED" ? "default" : "outline"}>
                            {s.status}
                          </Badge>
                          <span className="font-medium">
                            Payout: {formatPaiseToInr(s.driverPayoutPaise)}
                          </span>
                          <span className="text-muted-foreground">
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
                          variant="outline"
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
                          <Send className="mr-1 h-3.5 w-3.5" />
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

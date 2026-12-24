"use client";

import {
  formatPaiseToInr,
  MUMBAI_AIRPORT,
  type CreatePaymentOrderResponseDto,
  type PassengerPaymentDto,
  type PaymentReceiptDto,
  type PaymentRefundDto,
  type RideBookingDto,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import {
  CarFront,
  CheckCircle2,
  Clock,
  CreditCard,
  Receipt,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayFailedEvent {
  error?: {
    code?: string;
    description?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: string, handler: (resp: RazorpayFailedEvent) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}
import { LiveRideSafetyPanel } from "@/components/dashboards/live-ride-safety-panel";
import { StateBanner, VehicleIllustration } from "@/components/ui/aero-primitives";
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

function formatIst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    timeZone: MUMBAI_AIRPORT.timezone,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function bookingStatusVariant(
  status: RideBookingDto["status"],
): "teal" | "sky" | "warning" | "danger" | "secondary" | "outline" {
  if (
    status === "CONFIRMED" ||
    status === "DRIVER_ASSIGNED" ||
    status === "PICKUP" ||
    status === "IN_PROGRESS" ||
    status === "COMPLETED"
  ) {
    return "teal";
  }
  if (status === "AWAITING_PAYMENT") {
    return "warning";
  }
  if (status === "CANCELLED") {
    return "danger";
  }
  if (status === "EXPIRED") {
    return "secondary";
  }
  return "sky";
}

export interface PassengerBookingsPanelProps {
  initialBookings: RideBookingDto[];
  onBookingsChanged: () => void;
}

/**
 * Shared ride bookings panel displaying time-limited seat reservations,
 * all 11 ride lifecycle states, smart waiting controls, quote lock / renewed
 * acceptance alerts, and transparent integer-paise fare breakdowns.
 */
export function PassengerBookingsPanel({
  initialBookings,
  onBookingsChanged,
}: PassengerBookingsPanelProps) {
  const { getToken } = useSupabaseAuth();
  const [bookings, setBookings] = useState<RideBookingDto[]>(initialBookings);
  const [payments, setPayments] = useState<PassengerPaymentDto[]>([]);
  const [receiptByPaymentId, setReceiptByPaymentId] = useState<Record<string, PaymentReceiptDto>>(
    {},
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setBookings(initialBookings);
  }, [initialBookings]);

  const loadPayments = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const res = await apiFetch<{ success: true; payments: PassengerPaymentDto[] }>(
        "/payments/my",
        { token },
      );
      setPayments(res.payments);
    } catch {
      // Non-fatal: bookings still display if payment list is temporarily unavailable.
    }
  }, [getToken]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments, initialBookings]);

  async function runBookingAction(
    bookingId: string,
    path: string,
    init: RequestInit,
    successMessage: string,
  ) {
    setBusyId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; booking: RideBookingDto }>(path, {
        ...init,
        token,
      });
      setBookings((prev) => prev.map((b) => (b.id === res.booking.id ? res.booking : b)));
      setNotice(successMessage);
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booking action failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function startUpiPayment(bookingId: string) {
    setBusyId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const orderRes = await apiFetch<CreatePaymentOrderResponseDto>("/payments/orders", {
        method: "POST",
        body: JSON.stringify({ bookingId }),
        token,
      });
      void loadPayments();

      if (orderRes.checkoutConfig.providerMode === "mock") {
        setNotice(
          `Order ${orderRes.payment.razorpayOrderId} created in mock mode (${formatPaiseToInr(orderRes.payment.amountPaise)}). Set PAYMENT_PROVIDER_MODE=sandbox with Razorpay test keys in apps/api/.env to launch Standard Checkout (UPI / Cards / Net Banking).`,
        );
        return;
      }

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        setError("Unable to load Razorpay Checkout script. Please check your connection and retry.");
        return;
      }

      const cfg = orderRes.checkoutConfig;
      const paymentRecordId = orderRes.payment.id;
      let checkoutTerminalEvent = false;

      const rzp = new window.Razorpay({
        key: cfg.keyId,
        order_id: cfg.orderId,
        amount: cfg.amountPaise,
        currency: cfg.currency,
        name: cfg.name,
        description: cfg.description,
        prefill: cfg.prefill,
        method: cfg.method,
        config: cfg.config,
        theme: { color: "#0f172a" },
        modal: {
          escape: true,
          confirm_close: true,
          ondismiss: async () => {
            if (checkoutTerminalEvent) return;
            try {
              const cancelToken = await getToken();
              const cancelRes = await apiFetch<{
                success: true;
                payment: PassengerPaymentDto;
                bookingConfirmed: boolean;
              }>(`/payments/orders/${encodeURIComponent(cfg.orderId)}/cancel`, {
                method: "POST",
                body: JSON.stringify({
                  reason: "Checkout closed by passenger before completion.",
                }),
                token: cancelToken,
              });
              if (cancelRes.payment.status === "CAPTURED") {
                setNotice(
                  cancelRes.bookingConfirmed
                    ? "Payment verified via Razorpay and shared ride is now CONFIRMED!"
                    : "Payment verified! Waiting for co-passenger payments to confirm the ride.",
                );
              } else if (cancelRes.payment.status === "AUTHORIZED") {
                setNotice(
                  "Payment is authorized and pending gateway capture. Use 'Check Payment Status' shortly.",
                );
              } else {
                setNotice(
                  "Payment cancelled before completion. You can retry anytime before the reservation expires.",
                );
              }
              void loadPayments();
              onBookingsChanged();
            } catch {
              setNotice("Payment window closed. Use 'Check Payment Status' if amount was debited.");
              void loadPayments();
            }
          },
        },
        handler: async (resp: RazorpayCheckoutResponse) => {
          checkoutTerminalEvent = true;
          try {
            const verifyToken = await getToken();
            const verified = await apiFetch<{
              success: true;
              payment: PassengerPaymentDto;
              bookingConfirmed: boolean;
            }>("/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              }),
              token: verifyToken,
            });
            if (verified.payment.status === "AUTHORIZED") {
              setNotice(
                "Payment authorized and pending capture from Razorpay. Click 'Check Payment Status' shortly to confirm.",
              );
            } else if (verified.bookingConfirmed) {
              setNotice("Payment verified via Razorpay and shared ride is now CONFIRMED!");
            } else {
              setNotice(
                "Your payment is verified! Waiting for co-passenger payments to confirm the ride.",
              );
            }
            void loadPayments();
            onBookingsChanged();
          } catch (verifyErr) {
            setError(
              verifyErr instanceof Error
                ? verifyErr.message
                : "Payment verification failed. Contact support if debited.",
            );
          }
        },
      });
      rzp.on("payment.failed", (resp) => {
        checkoutTerminalEvent = true;
        const failedPaymentId = resp.error?.metadata?.payment_id;
        setError(
          resp.error?.description ?? "Payment failed at gateway. Please retry with another method.",
        );
        void (async () => {
          if (failedPaymentId) {
            try {
              const syncToken = await getToken();
              await apiFetch(`/payments/${encodeURIComponent(paymentRecordId)}/sync`, {
                method: "POST",
                body: JSON.stringify({ razorpayPaymentId: failedPaymentId }),
                token: syncToken,
              });
            } catch {
              // Non-fatal: webhook or manual sync can reconcile.
            }
          }
          void loadPayments();
        })();
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to initiate Razorpay payment.");
    } finally {
      setBusyId(null);
    }
  }

  async function syncPaymentStatus(paymentId: string) {
    setBusyId(paymentId);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{
        success: true;
        payment: PassengerPaymentDto;
        bookingConfirmed: boolean;
      }>(`/payments/${encodeURIComponent(paymentId)}/sync`, {
        method: "POST",
        body: JSON.stringify({}),
        token,
      });
      if (res.bookingConfirmed) {
        setNotice("Payment confirmed via Razorpay and shared ride is now CONFIRMED!");
      } else if (res.payment.status === "CAPTURED") {
        setNotice("Payment is captured! Waiting for co-passenger payments to confirm the ride.");
      } else if (res.payment.status === "AUTHORIZED") {
        setNotice("Payment is still pending capture at Razorpay.");
      } else if (res.payment.status === "FAILED") {
        setError(res.payment.failureReason ?? "Payment failed. Please retry.");
      } else {
        setNotice(`Payment status is ${res.payment.status}.`);
      }
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to check payment status.");
    } finally {
      setBusyId(null);
    }
  }

  async function viewReceipt(paymentId: string) {
    setBusyId(paymentId);
    setError(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; receipt: PaymentReceiptDto }>(
        `/payments/${encodeURIComponent(paymentId)}/receipt`,
        { token },
      );
      setReceiptByPaymentId((prev) => ({ ...prev, [paymentId]: res.receipt }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load payment receipt.");
    } finally {
      setBusyId(null);
    }
  }

  async function cancelWithRefund(bookingId: string) {
    setBusyId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{
        success: true;
        booking: RideBookingDto;
        refunds: PaymentRefundDto[];
      }>(`/payments/bookings/${encodeURIComponent(bookingId)}/cancel-with-refund`, {
        method: "POST",
        body: JSON.stringify({ reason: "Passenger cancelled shared booking." }),
        token,
      });
      setBookings((prev) => prev.map((b) => (b.id === res.booking.id ? res.booking : b)));
      const refundNote =
        res.refunds.length > 0
          ? ` Initiated ${res.refunds.length} refund record(s).`
          : "";
      setNotice(`Booking cancelled.${refundNote}`);
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancellation failed.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="overflow-hidden border-slate-200/90 shadow-aero">
      <CardHeader className="border-b border-slate-100 bg-slate-50/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-[#0B1426]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1426] text-[#38BDF8]">
              <Receipt className="h-4 w-4" aria-hidden="true" />
            </span>
            Shared Ride Bookings & Fare Breakdown
          </CardTitle>
          <Badge variant="sky">Precision: Integer Paise (INR)</Badge>
        </div>
        <CardDescription>
          Accept or decline time-limited seat reservations. Fares lock upon acceptance and
          never silently increase if another passenger joins or cancels.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 pt-5">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}

        {bookings.length === 0 ? (
          <StateBanner
            kind="empty"
            message="No shared ride bookings yet. Select a compatible match above to reserve seats."
          />
        ) : (
          bookings.map((booking) => {
            const fb = booking.currentUserSummary.fareBreakdown;
            const bookingPayment = payments.find(
              (p) => p.rideBookingId === booking.id && p.quoteVersion === booking.quoteVersion,
            );
            const hasCapturedPayment =
              bookingPayment?.status === "CAPTURED" ||
              bookingPayment?.status === "PARTIALLY_REFUNDED" ||
              bookingPayment?.status === "REFUNDED";
            const canPay =
              booking.status === "AWAITING_PAYMENT" &&
              booking.currentUserMemberStatus === "ACCEPTED" &&
              !hasCapturedPayment;
            const receipt = bookingPayment ? receiptByPaymentId[bookingPayment.id] : undefined;
            const needsAction =
              (booking.status === "AWAITING_ACCEPTANCE" || booking.status === "AWAITING_PAYMENT") &&
              (booking.currentUserMemberStatus === "RESERVED" ||
                booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED");
            const canCancel =
              booking.status !== "IN_PROGRESS" &&
              booking.status !== "COMPLETED" &&
              booking.status !== "CANCELLED" &&
              booking.status !== "EXPIRED" &&
              (booking.currentUserMemberStatus === "RESERVED" ||
                booking.currentUserMemberStatus === "ACCEPTED" ||
                booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED");

            return (
              <div
                key={booking.id}
                className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="hidden rounded-xl border border-slate-100 bg-slate-50 p-1.5 sm:block">
                      <VehicleIllustration category={booking.vehicleCategory} />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={bookingStatusVariant(booking.status)}>
                          {booking.status}
                        </Badge>
                        <Badge variant="sky" className="gap-1">
                          <CarFront className="h-3 w-3" aria-hidden="true" />
                          {booking.vehicleLabel}
                        </Badge>
                        <Badge variant="secondary">
                          {booking.departureMode === "WAIT_FOR_MORE"
                            ? "Waiting for more riders"
                            : "Depart immediately"}
                        </Badge>
                        <Badge variant="outline">Quote v{booking.quoteVersion}</Badge>
                      </div>
                      {bookingPayment && (
                        <Badge
                          variant={
                            hasCapturedPayment
                              ? "emerald"
                              : bookingPayment.status === "FAILED" ||
                                  bookingPayment.status === "CANCELLED"
                                ? "danger"
                                : "warning"
                          }
                        >
                          Payment: {bookingPayment.status}
                          {bookingPayment.paymentMethodHint
                            ? ` (${bookingPayment.paymentMethod ?? "method"} • ${bookingPayment.paymentMethodHint})`
                            : ""}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-start gap-1 tabular-nums sm:items-end">
                    <Badge variant="emerald" className="font-bold">
                      Save {formatPaiseToInr(fb.savingsPaise)} ({fb.savingsPercent}%)
                    </Badge>
                    <span className="font-display text-lg font-extrabold text-[#0B1426]">
                      {formatPaiseToInr(fb.totalFarePaise)}
                    </span>
                  </div>
                </div>

                {booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED" && (
                  <StateBanner
                    kind="warning"
                    title={`Quote v${booking.quoteVersion} updated — re-acceptance required`}
                    message="The group changed and the quote was recalculated. Please review the updated breakdown below and explicitly accept or decline."
                  />
                )}

                <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-3 py-2 text-slate-600 tabular-nums">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                    Pickup: <strong className="text-[#0B1426]">{formatIst(booking.plannedPickupAt)}</strong> (BOM {booking.pickupTerminal})
                  </span>
                  <span>
                    Seats: {booking.totalSeatsUsed}/{booking.maxSeats} • Luggage:{" "}
                    {booking.totalLuggageUnits}/{booking.maxLuggageUnits}
                  </span>
                  <span>Reservation expires: {formatIst(booking.reservationExpiresAt)}</span>
                  <span>
                    Accepted: {booking.acceptedMemberCount}/{booking.activeMemberCount}
                  </span>
                </div>

                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="font-display text-xs font-bold uppercase tracking-wider text-[#0B1426]">
                      Your Fare Breakdown
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Base & Airport Pickup Share</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(fb.baseAndPickupSharePaise)}
                      </strong>
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Shared Route Segments</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(fb.sharedSegmentsPaise)}
                      </strong>
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Exclusive Detour / Solo Leg</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(fb.exclusiveDetourPaise)}
                      </strong>
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Toll Share</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(fb.tollSharePaise)}
                      </strong>
                    </p>
                    <p className="flex justify-between gap-2 border-t border-slate-200 pt-1 text-slate-500 tabular-nums">
                      <span>Solo Fare Comparison</span>
                      <span className="line-through">{formatPaiseToInr(fb.soloFarePaise)}</span>
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="font-display text-xs font-bold uppercase tracking-wider text-[#0B1426]">
                      Group Quote Transparency
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Total Quoted Group Fare</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(booking.quotedGroupFarePaise)}
                      </strong>
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Platform Commission ({(booking.platformCommissionBps / 100).toFixed(2)}%)</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(booking.platformCommissionPaise)}
                      </strong>
                    </p>
                    <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                      <span>Driver Payout</span>
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(booking.driverPayoutPaise)}
                      </strong>
                    </p>
                    {booking.currentUserSummary.quoteLockedAt && (
                      <p className="flex items-center gap-1 pt-0.5 font-semibold text-[#15803D]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Quote v{booking.currentUserSummary.acceptedQuoteVersion} locked
                      </p>
                    )}
                    {booking.currentUserSummary.boardingOtp && (
                      <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-[#38BDF8]/30 bg-[#0B1426] px-4 py-2.5 text-white shadow-sm">
                        <div className="flex flex-col">
                          <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#38BDF8]">
                            Boarding OTP
                          </span>
                          <span className="text-[10px] text-slate-300">
                            Share only with verified driver
                          </span>
                        </div>
                        <span className="border-l border-dashed border-white/30 pl-4 font-mono text-lg font-extrabold tracking-[0.26em] text-[#00BFA6] tabular-nums">
                          {booking.currentUserSummary.boardingOtp}
                        </span>
                      </div>
                    )}
                    {booking.cancellationReason && (
                      <p className="font-medium text-rose-700">
                        Reason: {booking.cancellationReason}
                      </p>
                    )}
                  </div>
                </div>

                {fb.segments.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-500 tabular-nums">
                    {fb.segments.map((seg) => (
                      <li key={seg.segmentIndex}>
                        {seg.label} ({(seg.distanceMeters / 1000).toFixed(1)} km,{" "}
                        {seg.isExclusiveDetour
                          ? "exclusive leg"
                          : `shared by ${seg.ridersSharingCount}`}
                        ): <strong className="text-[#0B1426]">{formatPaiseToInr(seg.allocatedPaise)}</strong>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  {needsAction && (
                    <>
                      <Button
                        size="sm"
                        variant="teal"
                        disabled={busyId === booking.id}
                        onClick={() =>
                          void runBookingAction(
                            booking.id,
                            `/passenger/bookings/${encodeURIComponent(booking.id)}/respond`,
                            {
                              method: "POST",
                              body: JSON.stringify({
                                action: "ACCEPT",
                                expectedQuoteVersion: booking.quoteVersion,
                              }),
                            },
                            `Quote v${booking.quoteVersion} accepted and locked.`,
                          )
                        }
                      >
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        {booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED"
                          ? `Re-Accept Quote v${booking.quoteVersion}`
                          : "Accept Quote"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === booking.id}
                        onClick={() =>
                          void runBookingAction(
                            booking.id,
                            `/passenger/bookings/${encodeURIComponent(booking.id)}/respond`,
                            {
                              method: "POST",
                              body: JSON.stringify({
                                action: "DECLINE",
                                expectedQuoteVersion: booking.quoteVersion,
                              }),
                            },
                            "Proposed ride declined. Your trip has been returned to UNMATCHED.",
                          )
                        }
                      >
                        <XCircle className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        Decline
                      </Button>
                    </>
                  )}
                  {booking.departureMode === "WAIT_FOR_MORE" &&
                    (booking.status === "AWAITING_ACCEPTANCE" ||
                      booking.status === "AWAITING_PAYMENT") && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === booking.id}
                        onClick={() =>
                          void runBookingAction(
                            booking.id,
                            `/passenger/bookings/${encodeURIComponent(booking.id)}/departure-mode`,
                            {
                              method: "PATCH",
                              body: JSON.stringify({ departureMode: "DEPART_IMMEDIATELY" }),
                            },
                            "Switched to depart immediately.",
                          )
                        }
                      >
                        Depart Immediately
                      </Button>
                    )}
                  {canPay && (
                    <Button
                      size="sm"
                      variant="teal"
                      disabled={busyId === booking.id}
                      onClick={() => void startUpiPayment(booking.id)}
                    >
                      <CreditCard className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      {bookingPayment &&
                      (bookingPayment.status === "FAILED" ||
                        bookingPayment.status === "CANCELLED" ||
                        bookingPayment.status === "EXPIRED")
                        ? `Retry Payment • ${formatPaiseToInr(fb.totalFarePaise)}`
                        : `Pay with Razorpay (UPI / Card / NetBanking) • ${formatPaiseToInr(fb.totalFarePaise)}`}
                    </Button>
                  )}
                  {bookingPayment &&
                    (bookingPayment.status === "CREATED" ||
                      bookingPayment.status === "AUTHORIZED") && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === bookingPayment.id}
                        onClick={() => void syncPaymentStatus(bookingPayment.id)}
                      >
                        Check Payment Status
                      </Button>
                    )}
                  {bookingPayment && hasCapturedPayment && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === bookingPayment.id}
                      onClick={() => void viewReceipt(bookingPayment.id)}
                    >
                      <Receipt className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      View Receipt
                    </Button>
                  )}
                  {canCancel && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyId === booking.id}
                      onClick={() =>
                        hasCapturedPayment
                          ? void cancelWithRefund(booking.id)
                          : void runBookingAction(
                              booking.id,
                              `/passenger/bookings/${encodeURIComponent(booking.id)}/cancel`,
                              { method: "POST" },
                              "Booking cancelled. Remaining passengers will not be silently charged more.",
                            )
                      }
                    >
                      {hasCapturedPayment ? "Cancel & Refund" : "Cancel Booking"}
                    </Button>
                  )}
                </div>

                {receipt && (
                  <div className="space-y-1.5 rounded-xl border border-[#00BFA6]/30 bg-[#E6F9F6] p-3.5 text-[11px] text-[#0B1426] tabular-nums">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-display font-bold text-[#007A6A]">
                      <span>Receipt {receipt.receiptNumber}</span>
                      <Badge variant="emerald">
                        {receipt.providerMode.toUpperCase()} • {receipt.paymentStatus}
                      </Badge>
                    </div>
                    <p className="text-slate-600">
                      Order: <code className="text-[#0B1426]">{receipt.razorpayOrderId}</code>
                      {receipt.razorpayPaymentId && (
                        <>
                          {" "}
                          • Payment:{" "}
                          <code className="text-[#0B1426]">{receipt.razorpayPaymentId}</code>
                        </>
                      )}
                    </p>
                    <p>
                      Total Paid:{" "}
                      <strong>{formatPaiseToInr(receipt.fareBreakdown.totalPaidPaise)}</strong> •
                      Refunded:{" "}
                      <strong>{formatPaiseToInr(receipt.fareBreakdown.refundedPaise)}</strong> •
                      Net Paid: <strong>{formatPaiseToInr(receipt.fareBreakdown.netPaidPaise)}</strong>
                    </p>
                    <p className="text-slate-600">
                      Platform Gross Commission:{" "}
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(receipt.marketplaceSplit.platformGrossCommissionPaise)}
                      </strong>{" "}
                      • Driver Earnings Share:{" "}
                      <strong className="text-[#0B1426]">
                        {formatPaiseToInr(receipt.marketplaceSplit.driverEarningsSharePaise)}
                      </strong>
                    </p>
                  </div>
                )}

                {(booking.status === "DRIVER_ASSIGNED" ||
                  booking.status === "PICKUP" ||
                  booking.status === "IN_PROGRESS" ||
                  booking.status === "COMPLETED" ||
                  booking.status === "CANCELLED") && (
                  <LiveRideSafetyPanel
                    bookingId={booking.id}
                    bookingStatus={booking.status}
                    onStatusEvent={onBookingsChanged}
                  />
                )}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

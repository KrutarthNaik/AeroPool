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
import { useAuth } from "@clerk/nextjs";
import {
  AlertTriangle,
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
): "default" | "secondary" | "outline" {
  if (
    status === "CONFIRMED" ||
    status === "DRIVER_ASSIGNED" ||
    status === "PICKUP" ||
    status === "IN_PROGRESS" ||
    status === "COMPLETED"
  ) {
    return "default";
  }
  if (status === "EXPIRED" || status === "CANCELLED") {
    return "secondary";
  }
  return "outline";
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
  const { getToken } = useAuth();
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
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-primary" />
            Shared Ride Bookings & Fare Breakdown
          </CardTitle>
          <Badge variant="outline">Precision: Integer Paise (INR)</Badge>
        </div>
        <CardDescription>
          Accept or decline time-limited seat reservations. Fares lock upon acceptance and
          never silently increase if another passenger joins or cancels.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
            {notice}
          </div>
        )}

        {bookings.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No shared ride bookings yet. Select a compatible match above to reserve seats.
          </p>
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
                className="space-y-3 rounded-lg border border-border bg-card p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={bookingStatusVariant(booking.status)}>
                      {booking.status}
                    </Badge>
                    <Badge variant="outline" className="gap-1">
                      <CarFront className="h-3 w-3" />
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
                          ? "default"
                          : bookingPayment.status === "FAILED" ||
                              bookingPayment.status === "CANCELLED"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      Payment: {bookingPayment.status}
                      {bookingPayment.paymentMethodHint
                        ? ` (${bookingPayment.paymentMethod ?? "method"} • ${bookingPayment.paymentMethodHint})`
                        : ""}
                    </Badge>
                  )}
                  <span className="font-semibold text-emerald-700">
                    Your Fare: {formatPaiseToInr(fb.totalFarePaise)} (Save{" "}
                    {formatPaiseToInr(fb.savingsPaise)} / {fb.savingsPercent}%)
                  </span>
                </div>

                {booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED" && (
                  <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      The group changed and quote <strong>v{booking.quoteVersion}</strong> was
                      recalculated. Please review the updated breakdown below and explicitly
                      accept or decline.
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    Pickup: {formatIst(booking.plannedPickupAt)} (BOM {booking.pickupTerminal})
                  </span>
                  <span>
                    Seats: {booking.totalSeatsUsed}/{booking.maxSeats} • Luggage:{" "}
                    {booking.totalLuggageUnits}/{booking.maxLuggageUnits}
                  </span>
                  <span>
                    Reservation expires: {formatIst(booking.reservationExpiresAt)}
                  </span>
                  <span>
                    Accepted: {booking.acceptedMemberCount}/{booking.activeMemberCount}
                  </span>
                </div>

                <div className="grid gap-2 rounded-md border border-border bg-secondary/30 p-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">Your Fare Breakdown</p>
                    <p className="text-muted-foreground">
                      Base & Airport Pickup Share:{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(fb.baseAndPickupSharePaise)}
                      </strong>
                    </p>
                    <p className="text-muted-foreground">
                      Shared Route Segments:{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(fb.sharedSegmentsPaise)}
                      </strong>
                    </p>
                    <p className="text-muted-foreground">
                      Exclusive Detour / Solo Leg:{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(fb.exclusiveDetourPaise)}
                      </strong>
                    </p>
                    <p className="text-muted-foreground">
                      Toll Share:{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(fb.tollSharePaise)}
                      </strong>
                    </p>
                    <p className="text-muted-foreground">
                      Solo Fare Comparison:{" "}
                      <span className="line-through">
                        {formatPaiseToInr(fb.soloFarePaise)}
                      </span>
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">Group Quote Transparency</p>
                    <p className="text-muted-foreground">
                      Total Quoted Group Fare:{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(booking.quotedGroupFarePaise)}
                      </strong>
                    </p>
                    <p className="text-muted-foreground">
                      Platform Commission ({(booking.platformCommissionBps / 100).toFixed(2)}%):{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(booking.platformCommissionPaise)}
                      </strong>
                    </p>
                    <p className="text-muted-foreground">
                      Driver Payout:{" "}
                      <strong className="text-foreground">
                        {formatPaiseToInr(booking.driverPayoutPaise)}
                      </strong>
                    </p>
                    {booking.currentUserSummary.quoteLockedAt && (
                      <p className="flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Quote v{booking.currentUserSummary.acceptedQuoteVersion} locked
                      </p>
                    )}
                    {booking.currentUserSummary.boardingOtp && (
                      <p className="rounded bg-primary/10 px-2 py-1 font-semibold text-primary inline-block">
                        Your Boarding OTP: {booking.currentUserSummary.boardingOtp}
                      </p>
                    )}
                    {booking.cancellationReason && (
                      <p className="text-red-700">Reason: {booking.cancellationReason}</p>
                    )}
                  </div>
                </div>

                {fb.segments.length > 0 && (
                  <ul className="space-y-0.5 pl-4 list-disc text-[11px] text-muted-foreground">
                    {fb.segments.map((seg) => (
                      <li key={seg.segmentIndex}>
                        {seg.label} ({(seg.distanceMeters / 1000).toFixed(1)} km,{" "}
                        {seg.isExclusiveDetour
                          ? "exclusive leg"
                          : `shared by ${seg.ridersSharingCount}`}{" "}
                        ): {formatPaiseToInr(seg.allocatedPaise)}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  {needsAction && (
                    <>
                      <Button
                        size="sm"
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
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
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
                        <XCircle className="mr-1 h-3.5 w-3.5" />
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
                      disabled={busyId === booking.id}
                      onClick={() => void startUpiPayment(booking.id)}
                    >
                      <CreditCard className="mr-1 h-3.5 w-3.5" />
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
                      <Receipt className="mr-1 h-3.5 w-3.5" />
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
                  <div className="space-y-1 rounded-md border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] text-emerald-950">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span>Receipt {receipt.receiptNumber}</span>
                      <span>
                        {receipt.providerMode.toUpperCase()} • {receipt.paymentStatus}
                      </span>
                    </div>
                    <p>
                      Order: <code>{receipt.razorpayOrderId}</code>
                      {receipt.razorpayPaymentId && (
                        <>
                          {" "}• Payment: <code>{receipt.razorpayPaymentId}</code>
                        </>
                      )}
                    </p>
                    <p>
                      Total Paid: <strong>{formatPaiseToInr(receipt.fareBreakdown.totalPaidPaise)}</strong>{" "}
                      • Refunded: <strong>{formatPaiseToInr(receipt.fareBreakdown.refundedPaise)}</strong>{" "}
                      • Net Paid: <strong>{formatPaiseToInr(receipt.fareBreakdown.netPaidPaise)}</strong>
                    </p>
                    <p>
                      Platform Gross Commission:{" "}
                      <strong>
                        {formatPaiseToInr(receipt.marketplaceSplit.platformGrossCommissionPaise)}
                      </strong>{" "}
                      • Driver Earnings Share:{" "}
                      <strong>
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

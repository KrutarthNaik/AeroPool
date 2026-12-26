"use client";

import {
  formatPaiseToInr,
  MUMBAI_AIRPORT,
  type CreatePaymentOrderResponseDto,
  type PassengerPaymentDto,
  type PaymentReceiptDto,
  type PaymentRefundDto,
  type PreferredPaymentMethod,
  type RideBookingDto,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import {
  CalendarClock,
  CarFront,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Loader2,
  MapPin,
  Radio,
  Receipt,
  Star,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import {
  BOOKING_TABS,
  categorizeBooking,
  filterAndSortBookings,
  formatBookingReference,
  getBookingActionPermissions,
  getBookingCounts,
  getBookingStatusPresentation,
  getMemberConfirmationLabel,
  getPaymentAndRefundPresentation,
  type BookingTabKey,
} from "@/lib/booking-presentation";

import {
  buildRazorpayPrefill,
  loadRazorpayCheckoutScript,
  validateCheckoutConfigForLaunch,
  type RazorpayCheckoutResponse,
} from "@/lib/razorpay-checkout";

const BOOKINGS_TAB_STORAGE_KEY = "aeropool_bookings_tab";
const VALID_TAB_KEYS = new Set<BookingTabKey>(BOOKING_TABS.map((t) => t.key));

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

export interface PassengerBookingsPanelProps {
  initialBookings: RideBookingDto[];
  onBookingsChanged: () => void;
}

/**
 * Organized My Bookings panel with 6 status-segregated tabs, dynamic counts,
 * persisted filter selection, readable customer-facing labels, collapsible
 * fare/route transparency, passenger-isolated cancellation/refund messaging,
 * and contextual tracking/receipt/feedback controls.
 */
export function PassengerBookingsPanel({
  initialBookings,
  onBookingsChanged,
}: PassengerBookingsPanelProps) {
  const { getToken } = useSupabaseAuth();
  const [bookings, setBookings] = useState<RideBookingDto[]>(initialBookings);
  const [payments, setPayments] = useState<PassengerPaymentDto[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [receiptByPaymentId, setReceiptByPaymentId] = useState<Record<string, PaymentReceiptDto>>(
    {},
  );
  const [receiptByBookingId, setReceiptByBookingId] = useState<Record<string, PaymentReceiptDto>>(
    {},
  );
  const [disputeBookingId, setDisputeBookingId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState("");
  const [activeTab, setActiveTab] = useState<BookingTabKey>("all");
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [openSafetyIds, setOpenSafetyIds] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const activeCheckoutBookingRef = useRef<string | null>(null);

  useEffect(() => {
    setBookings(initialBookings);
  }, [initialBookings]);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(BOOKINGS_TAB_STORAGE_KEY) as BookingTabKey | null;
      if (saved && VALID_TAB_KEYS.has(saved)) {
        setActiveTab(saved);
      }
    } catch {
      // sessionStorage unavailable (e.g., strict privacy mode).
    }
  }, []);

  function selectTab(next: BookingTabKey) {
    setActiveTab(next);
    try {
      window.sessionStorage.setItem(BOOKINGS_TAB_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  }

  const loadPayments = useCallback(async () => {
    setPaymentsLoading(true);
    try {
      const token = await getToken();
      if (!token) return;
      const res = await apiFetch<{ success: true; payments: PassengerPaymentDto[] }>(
        "/payments/my",
        { token },
      );
      setPayments(res.payments);
    } catch {
      // Non-fatal: bookings remain visible while payments reload.
    } finally {
      setPaymentsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments, initialBookings]);

  const counts = useMemo(() => getBookingCounts(bookings), [bookings]);
  const visibleBookings = useMemo(
    () => filterAndSortBookings(bookings, activeTab),
    [bookings, activeTab],
  );
  const activeTabMeta = BOOKING_TABS.find((t) => t.key === activeTab) ?? BOOKING_TABS[0]!;

  async function runBookingAction(
    bookingId: string,
    path: string,
    init: RequestInit,
    successMessage: string,
    nextTabOnSuccess?: BookingTabKey,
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
      setConfirmCancelId(null);
      setNotice(successMessage);
      if (nextTabOnSuccess && activeTab !== "all" && activeTab !== nextTabOnSuccess) {
        selectTab(nextTabOnSuccess);
      }
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booking action failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function startUpiPayment(bookingId: string) {
    if (activeCheckoutBookingRef.current) {
      return;
    }
    activeCheckoutBookingRef.current = bookingId;
    setBusyId(bookingId);
    setError(null);
    setNotice(null);
    let checkoutOpened = false;
    try {
      const token = await getToken();
      const orderRes = await apiFetch<CreatePaymentOrderResponseDto>("/payments/orders", {
        method: "POST",
        body: JSON.stringify({ bookingId }),
        token,
      });
      void loadPayments();

      const cfgValidation = validateCheckoutConfigForLaunch(orderRes.checkoutConfig);
      if (!cfgValidation.ok) {
        setError(cfgValidation.message);
        return;
      }

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || typeof window.Razorpay !== "function") {
        setError(
          "Unable to load Razorpay Standard Checkout script. Check your internet connection or ad blocker and retry.",
        );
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
        prefill: buildRazorpayPrefill(cfg.prefill),
        method: cfg.method,
        config: cfg.config,
        theme: { color: "#0f172a" },
        modal: {
          escape: true,
          confirm_close: true,
          ondismiss: async () => {
            if (checkoutTerminalEvent) return;
            setBusyId(bookingId);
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
                    ? "Payment verified via Razorpay and your shared ride is now confirmed."
                    : "Payment verified. Waiting for co-passenger payments to confirm the ride.",
                );
              } else if (cancelRes.payment.status === "AUTHORIZED") {
                setNotice(
                  "Payment is authorized and pending capture. Use 'Check Payment Status' shortly.",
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
            } finally {
              activeCheckoutBookingRef.current = null;
              setBusyId(null);
            }
          },
        },
        handler: async (resp: RazorpayCheckoutResponse) => {
          checkoutTerminalEvent = true;
          setBusyId(bookingId);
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
              setNotice("Payment verified via Razorpay and your shared ride is now confirmed.");
            } else {
              setNotice(
                "Your payment is verified. Waiting for co-passenger payments to confirm the ride.",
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
          } finally {
            activeCheckoutBookingRef.current = null;
            setBusyId(null);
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
          try {
            if (failedPaymentId) {
              const syncToken = await getToken();
              await apiFetch(`/payments/${encodeURIComponent(paymentRecordId)}/sync`, {
                method: "POST",
                body: JSON.stringify({ razorpayPaymentId: failedPaymentId }),
                token: syncToken,
              });
            }
          } catch {
            // Non-fatal: webhook or manual sync can reconcile.
          } finally {
            activeCheckoutBookingRef.current = null;
            setBusyId(null);
            void loadPayments();
          }
        })();
      });
      checkoutOpened = true;
      rzp.open();
    } catch (err) {
      checkoutOpened = false;
      setError(err instanceof Error ? err.message : "Unable to initiate Razorpay payment.");
    } finally {
      if (!checkoutOpened) {
        activeCheckoutBookingRef.current = null;
        setBusyId(null);
      }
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
        setNotice("Payment confirmed via Razorpay and your shared ride is now confirmed.");
      } else if (res.payment.status === "CAPTURED") {
        setNotice("Payment is captured. Waiting for co-passenger payments to confirm the ride.");
      } else if (res.payment.status === "AUTHORIZED") {
        setNotice("Payment is still pending capture at Razorpay.");
      } else if (res.payment.status === "FAILED") {
        setError(res.payment.failureReason ?? "Payment failed. Please retry.");
      } else {
        setNotice(`Payment status updated (${res.payment.status.toLowerCase()}).`);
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

  async function viewBookingReceipt(bookingId: string) {
    setBusyId(bookingId);
    setError(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; receipt: PaymentReceiptDto }>(
        `/payments/bookings/${encodeURIComponent(bookingId)}/receipt`,
        { token },
      );
      setReceiptByBookingId((prev) => ({ ...prev, [bookingId]: res.receipt }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load payment receipt.");
    } finally {
      setBusyId(null);
    }
  }

  async function switchPaymentPreference(bookingId: string, preferredPaymentMethod: PreferredPaymentMethod) {
    setBusyId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; booking: RideBookingDto }>(
        `/passenger/bookings/${encodeURIComponent(bookingId)}/payment-preference`,
        {
          method: "PATCH",
          body: JSON.stringify({ preferredPaymentMethod }),
          token,
        },
      );
      setBookings((prev) => prev.map((b) => (b.id === res.booking.id ? res.booking : b)));
      setNotice(
        preferredPaymentMethod === "CASH"
          ? "Payment preference updated to Cash (Pay Driver After Drop-Off)."
          : "Payment preference updated to UPI (Razorpay After Drop-Off).",
      );
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update payment preference.");
    } finally {
      setBusyId(null);
    }
  }

  async function markCashPaid(booking: RideBookingDto) {
    const ref = formatBookingReference(booking.id);
    setBusyId(booking.id);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(`/payments/bookings/${encodeURIComponent(booking.id)}/cash/mark-paid`, {
        method: "POST",
        body: JSON.stringify({ note: "Passenger confirmed cash handed to driver." }),
        token,
      });
      setNotice(
        `Cash payment marked for ${ref}. Status is now Awaiting Cash Confirmation until your driver confirms receipt of ${formatPaiseToInr(booking.currentUserSummary.fareBreakdown.totalFarePaise)}.`,
      );
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to mark cash payment.");
    } finally {
      setBusyId(null);
    }
  }

  async function submitDispute(booking: RideBookingDto) {
    if (disputeReason.trim().length < 5) {
      setError("Please describe the payment issue (at least 5 characters).");
      return;
    }
    setBusyId(booking.id);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(`/payments/bookings/${encodeURIComponent(booking.id)}/dispute`, {
        method: "POST",
        body: JSON.stringify({ reason: disputeReason.trim() }),
        token,
      });
      setDisputeBookingId(null);
      setDisputeReason("");
      setNotice(
        `Payment dispute submitted for ${formatBookingReference(booking.id)}. An administrator will review it. Your AeroShield safety tools remain fully available.`,
      );
      void loadPayments();
      onBookingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit payment dispute.");
    } finally {
      setBusyId(null);
    }
  }

  async function cancelWithRefund(booking: RideBookingDto) {
    const ref = formatBookingReference(booking.id);
    setBusyId(booking.id);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{
        success: true;
        booking: RideBookingDto;
        refunds: PaymentRefundDto[];
        coPassengerRefundsInitiated?: number;
      }>(`/payments/bookings/${encodeURIComponent(booking.id)}/cancel-with-refund`, {
        method: "POST",
        body: JSON.stringify({ reason: "Passenger cancelled shared booking." }),
        token,
      });
      setBookings((prev) => prev.map((b) => (b.id === res.booking.id ? res.booking : b)));
      setConfirmCancelId(null);

      const ownRefund = res.refunds[0];
      const refundNote = ownRefund
        ? ownRefund.status === "PROCESSED"
          ? ` Your refund of ${formatPaiseToInr(ownRefund.amountPaise)} is successful${
              ownRefund.cancellationFeePaise > 0
                ? ` (${formatPaiseToInr(ownRefund.cancellationFeePaise)} pickup-stage fee applied)`
                : ""
            }.`
          : ownRefund.status === "FAILED"
            ? ` Refund failed (${ownRefund.failureReason ?? "gateway error"}). Support can retry it.`
            : ` Your refund of ${formatPaiseToInr(ownRefund.amountPaise)} has been initiated.`
        : " No refund was applicable for this booking.";

      const groupNote =
        res.booking.status === "CANCELLED"
          ? ` Booking ${ref} has been cancelled.`
          : ` You left booking ${ref}. Remaining passengers must explicitly accept any revised fare.`;

      setNotice(`${groupNote}${refundNote}`.trim());
      if (activeTab !== "all" && activeTab !== "cancelled") {
        selectTab("cancelled");
      }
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
            My Bookings
          </CardTitle>
          <div className="flex items-center gap-2">
            {paymentsLoading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Syncing payments
              </span>
            )}
            <Badge variant="sky">{counts.all} Total</Badge>
          </div>
        </div>
        <CardDescription>
          Manage your shared airport reservations, live rides, receipts, and cancellations. Accepted
          quotes stay locked and never silently increase if another passenger changes plans.
        </CardDescription>

        <div
          role="tablist"
          aria-label="Booking categories"
          className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          {BOOKING_TABS.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => selectTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  selected
                    ? "border-[#0B1426] bg-[#0B1426] text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-[#0B1426]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    selected ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {counts[tab.key]}
                </span>
              </button>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-5">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}

        {bookings.some((b) => {
          const ps = b.currentUserSummary.paymentStatus;
          return (
            Boolean(b.currentUserSummary.droppedOffAt) &&
            (ps === "AWAITING_PAYMENT" || ps === "UPI_PENDING" || ps === "AWAITING_CASH_CONFIRMATION" || ps === "FAILED")
          );
        }) && (
          <StateBanner
            kind="warning"
            title="Post-ride payment due"
            message="One or more completed journeys have an outstanding fare. Pay via UPI (Razorpay) or Cash below. Emergency SOS and AeroShield safety tools are never restricted."
          />
        )}

        {visibleBookings.length === 0 ? (
          <StateBanner kind="empty" message={activeTabMeta.emptyMessage} />
        ) : (
          visibleBookings.map((booking) => {
            const ref = formatBookingReference(booking.id);
            const category = categorizeBooking(booking);
            const statusInfo = getBookingStatusPresentation(booking);
            const memberInfo = getMemberConfirmationLabel(booking);
            const bookingPayment = payments.find(
              (p) => p.rideBookingId === booking.id && p.quoteVersion === booking.quoteVersion,
            );
            const payInfo = getPaymentAndRefundPresentation(booking, bookingPayment);
            const perms = getBookingActionPermissions(booking, bookingPayment);
            const fb = booking.currentUserSummary.fareBreakdown;
            const receipt =
              receiptByBookingId[booking.id] ??
              (bookingPayment ? receiptByPaymentId[bookingPayment.id] : undefined);
            const isConfirmingCancel = confirmCancelId === booking.id;
            const isSafetyOpen = Boolean(openSafetyIds[booking.id]);
            const isDroppedOff = Boolean(booking.currentUserSummary.droppedOffAt);
            const prefMethod = booking.currentUserSummary.preferredPaymentMethod ?? "UPI";

            return (
              <div
                key={booking.id}
                className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm"
              >
                {/* Header: Reference, Status, Fare & Savings */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="hidden rounded-xl border border-slate-100 bg-slate-50 p-1.5 sm:block">
                      <VehicleIllustration category={booking.vehicleCategory} />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-extrabold tracking-wide text-[#0B1426]">
                          {ref}
                        </span>
                        <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                        <Badge variant={memberInfo.variant}>{memberInfo.label}</Badge>
                        {booking.safetyPreferences?.womenOnlyPassengers && (
                          <Badge variant="sky">Women-Only Pool</Badge>
                        )}
                        {booking.safetyPreferences?.womanDriverRequired && (
                          <Badge variant="sky">Woman Driver</Badge>
                        )}
                        {booking.safetyPreferences?.noSoloLegRequired && (
                          <Badge variant="outline">No Solo Leg</Badge>
                        )}
                        {statusInfo.capacityNote && (
                          <Badge variant="outline">{statusInfo.capacityNote}</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                        <span className="inline-flex items-center gap-1 font-medium text-[#0B1426]">
                          <MapPin className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                          BOM {booking.pickupTerminal} → {booking.currentUserSummary.generalArea}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <CarFront className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          {booking.vehicleLabel}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-start gap-1 tabular-nums sm:items-end">
                    <span className="font-display text-lg font-extrabold text-[#0B1426]">
                      {formatPaiseToInr(fb.totalFarePaise)}
                    </span>
                    <Badge variant="emerald" className="font-bold">
                      Save {formatPaiseToInr(fb.savingsPaise)} ({fb.savingsPercent}%)
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      Pay After Ride • {prefMethod === "CASH" ? "Cash" : "UPI"}
                    </Badge>
                  </div>
                </div>

                {/* Key Trip Metadata & Payment/Refund Pills */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-slate-600 tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                      Pickup: <strong className="text-[#0B1426]">{formatIst(booking.plannedPickupAt)}</strong>
                    </span>
                    <span>
                      Seats: {booking.totalSeatsUsed}/{booking.maxSeats} • Confirmed:{" "}
                      {booking.acceptedMemberCount}/{booking.activeMemberCount}
                    </span>
                    {(category === "current" || booking.status === "AWAITING_PAYMENT") && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                        Quote expires: {formatIst(booking.reservationExpiresAt)}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={payInfo.paymentVariant}>
                      {payInfo.paymentLabel}
                      {bookingPayment?.paymentMethodHint
                        ? ` • ${bookingPayment.paymentMethodHint}`
                        : ""}
                    </Badge>
                    {(payInfo.refundStatus !== "NOT_APPLICABLE" ||
                      category === "cancelled") && (
                      <Badge variant={payInfo.refundVariant}>
                        Refund: {payInfo.refundLabel}
                        {payInfo.latestRefund
                          ? ` (${formatPaiseToInr(payInfo.latestRefund.amountPaise)})`
                          : ""}
                      </Badge>
                    )}
                  </div>
                </div>

                {booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED" &&
                  category === "current" && (
                    <StateBanner
                      kind="warning"
                      title={`Updated quote v${booking.quoteVersion} requires your confirmation`}
                      message="The group changed and fares were recalculated. Review the details below and explicitly accept or decline before paying."
                    />
                  )}

                {booking.cancellationReason &&
                  (category === "cancelled" || category === "expired_declined") && (
                    <p className="text-[11px] font-medium text-slate-600">
                      Note: {booking.cancellationReason}
                    </p>
                  )}

                {payInfo.latestRefund?.status === "FAILED" &&
                  payInfo.latestRefund.failureReason && (
                    <StateBanner
                      kind="error"
                      message={`Refund failed for ${ref}: ${payInfo.latestRefund.failureReason}`}
                    />
                  )}

                {booking.currentUserSummary.boardingOtp && perms.canTrackRide && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-[#38BDF8]/30 bg-[#0B1426] px-4 py-2.5 text-white shadow-sm">
                    <div className="flex flex-col">
                      <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#38BDF8]">
                        Boarding OTP
                      </span>
                      <span className="text-[10px] text-slate-300">
                        Share only with your verified driver at BOM {booking.pickupTerminal}
                      </span>
                    </div>
                    <span className="border-l border-dashed border-white/30 pl-4 font-mono text-lg font-extrabold tracking-[0.26em] text-[#00BFA6] tabular-nums">
                      {booking.currentUserSummary.boardingOtp}
                    </span>
                  </div>
                )}

                {isDroppedOff && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00BFA6]/35 bg-[#E6F9F6] px-3.5 py-2.5 text-[#0B1426]">
                    <div>
                      <p className="font-display text-xs font-extrabold text-[#007A6A]">
                        Journey Completed
                      </p>
                      <p className="text-[11px] text-slate-700">
                        Final locked fare: <strong className="tabular-nums">{formatPaiseToInr(fb.totalFarePaise)}</strong> • Pay now via UPI or Cash
                        {booking.currentUserSummary.cashMarkedPaidByPassengerAt &&
                        booking.currentUserSummary.paymentStatus === "AWAITING_CASH_CONFIRMATION"
                          ? " (awaiting driver confirmation)"
                          : ""}
                      </p>
                    </div>
                    <Badge variant={payInfo.paymentVariant}>{payInfo.paymentLabel}</Badge>
                  </div>
                )}

                {perms.canSwitchPaymentMethod && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Preferred method (pay after drop-off):
                    </span>
                    <div className="flex gap-1.5">
                      {(["UPI", "CASH"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => void switchPaymentPreference(booking.id, m)}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            prefMethod === m
                              ? "border-[#0B1426] bg-[#0B1426] text-white"
                              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          {m === "UPI" ? "UPI (Razorpay)" : "Cash to Driver"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Contextual Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {perms.canAcceptQuote && (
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
                              preferredPaymentMethod: prefMethod,
                            }),
                          },
                          `Booking confirmed for ${ref} (locked quote v${booking.quoteVersion}). Pay after reaching your destination.`,
                        )
                      }
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      {booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED"
                        ? `Confirm Updated Quote v${booking.quoteVersion}`
                        : "Confirm Booking (Pay After Ride)"}
                    </Button>
                  )}

                  {perms.canDeclineQuote && (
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
                          `Quote declined for ${ref}. Your trip has been returned to unmatched.`,
                          "expired_declined",
                        )
                      }
                    >
                      <XCircle className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      Decline Quote
                    </Button>
                  )}

                  {perms.canDepartImmediately && (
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
                          `Switched ${ref} to depart immediately. All passengers must confirm the locked quote before payment.`,
                        )
                      }
                    >
                      Depart Immediately
                    </Button>
                  )}

                  {perms.canPay && (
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
                        ? `Retry UPI Payment • ${formatPaiseToInr(fb.totalFarePaise)}`
                        : `Pay via UPI • ${formatPaiseToInr(fb.totalFarePaise)}`}
                    </Button>
                  )}

                  {perms.canMarkCashPaid && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === booking.id}
                      onClick={() => void markCashPaid(booking)}
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      I Paid Cash ({formatPaiseToInr(fb.totalFarePaise)})
                    </Button>
                  )}

                  {perms.canDisputePayment && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === booking.id}
                      onClick={() => {
                        setDisputeBookingId(disputeBookingId === booking.id ? null : booking.id);
                        setDisputeReason("");
                      }}
                    >
                      Dispute Payment
                    </Button>
                  )}

                  {perms.canCheckPaymentStatus && bookingPayment && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === bookingPayment.id}
                      onClick={() => void syncPaymentStatus(bookingPayment.id)}
                    >
                      Check Payment Status
                    </Button>
                  )}

                  {perms.canTrackRide && (
                    <Button
                      size="sm"
                      variant={isSafetyOpen ? "default" : "teal"}
                      onClick={() =>
                        setOpenSafetyIds((prev) => ({
                          ...prev,
                          [booking.id]: !prev[booking.id],
                        }))
                      }
                    >
                      <Radio className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      {isSafetyOpen ? "Hide Live Tracking" : "Track Ride"}
                    </Button>
                  )}

                  {perms.canLeaveFeedback && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setOpenSafetyIds((prev) => ({
                          ...prev,
                          [booking.id]: !prev[booking.id],
                        }))
                      }
                    >
                      <Star className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      {isSafetyOpen ? "Hide Feedback" : "Rate & Safety Feedback"}
                    </Button>
                  )}

                  {perms.canViewReceipt && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === booking.id || (bookingPayment ? busyId === bookingPayment.id : false)}
                      onClick={() =>
                        booking.currentUserSummary.paymentStatus === "PAID_CASH" || !bookingPayment
                          ? void viewBookingReceipt(booking.id)
                          : void viewReceipt(bookingPayment.id)
                      }
                    >
                      <Receipt className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      View Receipt
                    </Button>
                  )}

                  {perms.canCancel && !isConfirmingCancel && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyId === booking.id}
                      onClick={() => setConfirmCancelId(booking.id)}
                    >
                      {payInfo.hasCapturedPayment ? "Cancel & Refund" : "Cancel Booking"}
                    </Button>
                  )}
                </div>

                {disputeBookingId === booking.id && (
                  <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                    <p className="font-semibold">Report a payment dispute for {ref}</p>
                    <input
                      type="text"
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder="Describe the issue (e.g. driver has not confirmed cash handed over, UPI debited twice)..."
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-[#0B1426]"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busyId === booking.id}
                        onClick={() => void submitDispute(booking)}
                      >
                        Submit Dispute
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDisputeBookingId(null);
                          setDisputeReason("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {/* Inline Two-Step Cancel Confirmation */}
                {perms.canCancel && isConfirmingCancel && (
                  <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-900">
                    <p className="font-semibold">
                      Confirm cancellation for {ref}?
                    </p>
                    <p className="text-[11px] leading-relaxed">
                      {payInfo.hasCapturedPayment
                        ? booking.status === "DRIVER_ASSIGNED" || booking.status === "PICKUP"
                          ? "A 10% pickup-stage cancellation fee may apply to your payment. Your net eligible refund will be processed automatically."
                          : "Your captured payment is eligible for a 100% refund upon cancellation."
                        : "No payment has been charged for this booking, so no refund is required."}{" "}
                      Other passengers will not be silently charged more.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busyId === booking.id}
                        onClick={() =>
                          payInfo.hasCapturedPayment
                            ? void cancelWithRefund(booking)
                            : void runBookingAction(
                                booking.id,
                                `/passenger/bookings/${encodeURIComponent(booking.id)}/cancel`,
                                { method: "POST" },
                                `Booking ${ref} cancelled. No payment was charged, so no refund is applicable.`,
                                "cancelled",
                              )
                        }
                      >
                        {busyId === booking.id
                          ? "Cancelling..."
                          : payInfo.hasCapturedPayment
                            ? "Yes, Cancel & Initiate Refund"
                            : "Yes, Cancel Booking"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === booking.id}
                        onClick={() => setConfirmCancelId(null)}
                      >
                        Keep Booking
                      </Button>
                    </div>
                  </div>
                )}

                {/* Collapsible Secondary Fare & Route Details */}
                <details className="group rounded-xl border border-slate-200 bg-slate-50/60">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-[11px] font-semibold text-[#0B1426] hover:bg-slate-100/70">
                    <span>
                      Fare breakdown, route segments & group quote (v{booking.quoteVersion})
                    </span>
                    <ChevronDown
                      className="h-3.5 w-3.5 text-slate-500 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="space-y-3 border-t border-slate-200 p-3.5">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <p className="font-display text-[11px] font-bold uppercase tracking-wider text-[#0B1426]">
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
                        <p className="font-display text-[11px] font-bold uppercase tracking-wider text-[#0B1426]">
                          Group Quote Transparency
                        </p>
                        <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                          <span>Total Quoted Group Fare</span>
                          <strong className="text-[#0B1426]">
                            {formatPaiseToInr(booking.quotedGroupFarePaise)}
                          </strong>
                        </p>
                        <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                          <span>
                            Platform Commission ({(booking.platformCommissionBps / 100).toFixed(2)}%)
                          </span>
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
                        <p className="flex justify-between gap-2 text-slate-600 tabular-nums">
                          <span>Luggage Allocation</span>
                          <strong className="text-[#0B1426]">
                            {booking.totalLuggageUnits}/{booking.maxLuggageUnits} units
                          </strong>
                        </p>
                        {booking.currentUserSummary.quoteLockedAt && (
                          <p className="flex items-center gap-1 pt-0.5 font-semibold text-[#15803D]">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Quote v{booking.currentUserSummary.acceptedQuoteVersion} locked
                          </p>
                        )}
                      </div>
                    </div>

                    {fb.segments.length > 0 && (
                      <ul className="list-disc space-y-0.5 border-t border-slate-200 pl-4 pt-2 text-[11px] text-slate-500 tabular-nums">
                        {fb.segments.map((seg) => (
                          <li key={seg.segmentIndex}>
                            {seg.label} ({(seg.distanceMeters / 1000).toFixed(1)} km,{" "}
                            {seg.isExclusiveDetour
                              ? "exclusive leg"
                              : `shared by ${seg.ridersSharingCount}`}
                            ):{" "}
                            <strong className="text-[#0B1426]">
                              {formatPaiseToInr(seg.allocatedPaise)}
                            </strong>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </details>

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

                {isSafetyOpen && (perms.canTrackRide || perms.canLeaveFeedback) && (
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

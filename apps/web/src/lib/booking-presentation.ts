import type {
  PassengerPaymentDto,
  PaymentRefundDto,
  RideBookingDto,
} from "@aeropool/shared";

export type BookingTabKey =
  | "all"
  | "current"
  | "live"
  | "completed"
  | "cancelled"
  | "expired_declined";

export const BOOKING_TABS: ReadonlyArray<{ key: BookingTabKey; label: string; emptyMessage: string }> = [
  {
    key: "all",
    label: "All Bookings",
    emptyMessage: "No shared ride bookings yet. Select a compatible match above to reserve seats.",
  },
  {
    key: "current",
    label: "Current Bookings",
    emptyMessage: "No current reservations awaiting confirmation, payment, or driver assignment.",
  },
  {
    key: "live",
    label: "Live Rides",
    emptyMessage: "No live rides in progress right now. Assigned pickups and active trips appear here.",
  },
  {
    key: "completed",
    label: "Completed Bookings",
    emptyMessage: "No completed shared rides yet. Past trips and receipts appear here.",
  },
  {
    key: "cancelled",
    label: "Cancelled Bookings",
    emptyMessage: "No cancelled bookings.",
  },
  {
    key: "expired_declined",
    label: "Expired / Declined Bookings",
    emptyMessage: "No expired or declined quotes.",
  },
];

export type BadgeTone = "teal" | "emerald" | "sky" | "warning" | "danger" | "secondary" | "outline";

export function formatBookingReference(bookingId: string): string {
  const clean = bookingId.replace(/[^a-zA-Z0-9]/g, "");
  return `AP-${(clean.slice(-6) || "BOOKING").toUpperCase()}`;
}

export function isReservationExpired(booking: RideBookingDto, nowMs: number = Date.now()): boolean {
  if (
    booking.status !== "SEARCHING" &&
    booking.status !== "MATCHED" &&
    booking.status !== "AWAITING_ACCEPTANCE" &&
    booking.status !== "AWAITING_PAYMENT"
  ) {
    return false;
  }
  const expiresMs = Date.parse(booking.reservationExpiresAt);
  if (Number.isNaN(expiresMs)) return false;
  return expiresMs <= nowMs;
}

export function categorizeBooking(
  booking: RideBookingDto,
  nowMs: number = Date.now(),
): Exclude<BookingTabKey, "all"> {
  if (booking.status === "COMPLETED") {
    return "completed";
  }
  if (booking.status === "CANCELLED" || booking.currentUserMemberStatus === "CANCELLED") {
    return "cancelled";
  }
  if (
    booking.status === "EXPIRED" ||
    booking.currentUserMemberStatus === "EXPIRED" ||
    booking.currentUserMemberStatus === "DECLINED" ||
    isReservationExpired(booking, nowMs)
  ) {
    return "expired_declined";
  }
  if (
    booking.status === "DRIVER_ASSIGNED" ||
    booking.status === "PICKUP" ||
    booking.status === "IN_PROGRESS"
  ) {
    return "live";
  }
  return "current";
}

export function getBookingCounts(
  bookings: RideBookingDto[],
  nowMs: number = Date.now(),
): Record<BookingTabKey, number> {
  const counts: Record<BookingTabKey, number> = {
    all: bookings.length,
    current: 0,
    live: 0,
    completed: 0,
    cancelled: 0,
    expired_declined: 0,
  };
  for (const booking of bookings) {
    counts[categorizeBooking(booking, nowMs)] += 1;
  }
  return counts;
}

function toTimestamp(iso: string, fallback = 0): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? fallback : ms;
}

export function filterAndSortBookings(
  bookings: RideBookingDto[],
  tab: BookingTabKey,
  nowMs: number = Date.now(),
): RideBookingDto[] {
  const filtered =
    tab === "all" ? [...bookings] : bookings.filter((b) => categorizeBooking(b, nowMs) === tab);

  const isActive = (b: RideBookingDto) => {
    const cat = categorizeBooking(b, nowMs);
    return cat === "current" || cat === "live";
  };

  if (tab === "current" || tab === "live") {
    return filtered.sort((a, b) => toTimestamp(a.plannedPickupAt) - toTimestamp(b.plannedPickupAt));
  }
  if (tab === "completed" || tab === "cancelled" || tab === "expired_declined") {
    return filtered.sort((a, b) => toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt));
  }

  return filtered.sort((a, b) => {
    const aActive = isActive(a);
    const bActive = isActive(b);
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (aActive) {
      return toTimestamp(a.plannedPickupAt) - toTimestamp(b.plannedPickupAt);
    }
    return toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt);
  });
}

export interface BookingStatusPresentation {
  label: string;
  variant: BadgeTone;
  capacityNote: string | null;
}

export function getBookingStatusPresentation(
  booking: RideBookingDto,
  nowMs: number = Date.now(),
): BookingStatusPresentation {
  if (booking.status === "COMPLETED") {
    return { label: "Completed", variant: "emerald", capacityNote: null };
  }
  if (booking.status === "CANCELLED" || booking.currentUserMemberStatus === "CANCELLED") {
    return { label: "Cancelled", variant: "danger", capacityNote: null };
  }
  if (booking.currentUserMemberStatus === "DECLINED") {
    return { label: "Declined", variant: "secondary", capacityNote: null };
  }
  if (
    booking.status === "EXPIRED" ||
    booking.currentUserMemberStatus === "EXPIRED" ||
    isReservationExpired(booking, nowMs)
  ) {
    return { label: "Expired", variant: "secondary", capacityNote: null };
  }

  const seatsRemaining = Math.max(0, booking.maxSeats - booking.totalSeatsUsed);
  const luggageRemaining = Math.max(0, booking.maxLuggageUnits - booking.totalLuggageUnits);
  const openForMore =
    booking.departureMode === "WAIT_FOR_MORE" && seatsRemaining > 0 && luggageRemaining > 0;
  const capacityNote = openForMore
    ? `Open for additional riders (${seatsRemaining} seat${seatsRemaining === 1 ? "" : "s"} left)`
    : booking.totalSeatsUsed >= booking.maxSeats
      ? "Vehicle full · all seats allocated"
      : null;

  switch (booking.status) {
    case "SEARCHING":
      return { label: "Searching for Co-Passengers", variant: "sky", capacityNote };
    case "MATCHED":
      return { label: "Matched · Preparing Quote", variant: "sky", capacityNote };
    case "AWAITING_ACCEPTANCE":
      return {
        label: "Waiting for passenger confirmation",
        variant: "warning",
        capacityNote,
      };
    case "AWAITING_PAYMENT":
      return {
        label: "Awaiting Payment",
        variant: "warning",
        capacityNote,
      };
    case "CONFIRMED":
      return { label: "Confirmed · Assigning Driver", variant: "teal", capacityNote: null };
    case "DRIVER_ASSIGNED":
      return { label: "Driver Assigned", variant: "teal", capacityNote: null };
    case "PICKUP":
      return { label: "Driver at Pickup", variant: "teal", capacityNote: null };
    case "IN_PROGRESS":
      return { label: "Ride in Progress", variant: "emerald", capacityNote: null };
    default:
      return { label: booking.status, variant: "sky", capacityNote: null };
  }
}

export function getMemberConfirmationLabel(
  booking: RideBookingDto,
  nowMs: number = Date.now(),
): { label: string; variant: BadgeTone } {
  if (
    booking.status === "EXPIRED" ||
    booking.currentUserMemberStatus === "EXPIRED" ||
    isReservationExpired(booking, nowMs)
  ) {
    return { label: "Reservation Expired", variant: "secondary" };
  }
  switch (booking.currentUserMemberStatus) {
    case "RESERVED":
      return { label: "Seat Reserved · Confirm Quote", variant: "warning" };
    case "REACCEPTANCE_REQUIRED":
      return { label: "Updated Quote · Re-Accept Required", variant: "warning" };
    case "ACCEPTED":
      if (booking.status === "CONFIRMED" || booking.status === "DRIVER_ASSIGNED" || booking.status === "PICKUP" || booking.status === "IN_PROGRESS" || booking.status === "COMPLETED") {
        return { label: "Confirmed Passenger", variant: "emerald" };
      }
      return { label: `Quote Accepted & Locked (v${booking.currentUserSummary.acceptedQuoteVersion ?? booking.quoteVersion})`, variant: "teal" };
    case "DECLINED":
      return { label: "Quote Declined", variant: "secondary" };
    case "CANCELLED":
      return { label: "Cancelled by Passenger", variant: "danger" };
  }
}

export type RefundDisplayStatus =
  | "NOT_APPLICABLE"
  | "INITIATED"
  | "PROCESSING"
  | "SUCCESSFUL"
  | "FAILED";

export function deriveRefundStatus(refund: PaymentRefundDto | undefined): {
  status: RefundDisplayStatus;
  label: string;
  variant: BadgeTone;
} {
  if (!refund) {
    return { status: "NOT_APPLICABLE", label: "Not Applicable", variant: "outline" };
  }
  if (refund.status === "PROCESSED") {
    return { status: "SUCCESSFUL", label: "Refund Successful", variant: "emerald" };
  }
  if (refund.status === "FAILED") {
    return { status: "FAILED", label: "Refund Failed", variant: "danger" };
  }
  if (refund.razorpayRefundId) {
    return { status: "PROCESSING", label: "Refund Processing", variant: "sky" };
  }
  return { status: "INITIATED", label: "Refund Initiated", variant: "warning" };
}

export function getPaymentAndRefundPresentation(
  booking: RideBookingDto,
  payment: PassengerPaymentDto | undefined,
): {
  hasCapturedPayment: boolean;
  paymentLabel: string;
  paymentVariant: BadgeTone;
  refundStatus: RefundDisplayStatus;
  refundLabel: string;
  refundVariant: BadgeTone;
  latestRefund: PaymentRefundDto | undefined;
} {
  const latestRefund = payment?.refunds?.[0];
  const refundInfo = deriveRefundStatus(latestRefund);

  if (!payment) {
    const unpaidLabel =
      booking.status === "CANCELLED" || booking.status === "EXPIRED" || booking.currentUserMemberStatus === "DECLINED"
        ? "No Payment Charged"
        : booking.status === "AWAITING_PAYMENT"
          ? "Payment Due"
          : "Unpaid";
    return {
      hasCapturedPayment: false,
      paymentLabel: unpaidLabel,
      paymentVariant: unpaidLabel === "Payment Due" ? "warning" : "outline",
      refundStatus: "NOT_APPLICABLE",
      refundLabel: "Not Applicable",
      refundVariant: "outline",
      latestRefund: undefined,
    };
  }

  const hasCapturedPayment =
    payment.status === "CAPTURED" ||
    payment.status === "PARTIALLY_REFUNDED" ||
    payment.status === "REFUNDED";

  let paymentLabel: string;
  let paymentVariant: BadgeTone;
  switch (payment.status) {
    case "CREATED":
      paymentLabel = "Payment Pending";
      paymentVariant = "warning";
      break;
    case "AUTHORIZED":
      paymentLabel = "Authorized · Pending Capture";
      paymentVariant = "sky";
      break;
    case "CAPTURED":
      paymentLabel = "Payment Successful";
      paymentVariant = "emerald";
      break;
    case "PARTIALLY_REFUNDED":
      paymentLabel = "Partially Refunded";
      paymentVariant = "sky";
      break;
    case "REFUNDED":
      paymentLabel = "Refunded";
      paymentVariant = "secondary";
      break;
    case "FAILED":
      paymentLabel = "Payment Failed";
      paymentVariant = "danger";
      break;
    case "CANCELLED":
      paymentLabel = "Checkout Cancelled";
      paymentVariant = "danger";
      break;
    case "EXPIRED":
      paymentLabel = "Payment Link Expired";
      paymentVariant = "secondary";
      break;
  }

  return {
    hasCapturedPayment,
    paymentLabel,
    paymentVariant,
    refundStatus: refundInfo.status,
    refundLabel: refundInfo.label,
    refundVariant: refundInfo.variant,
    latestRefund,
  };
}

export interface BookingActionPermissions {
  canAcceptQuote: boolean;
  canDeclineQuote: boolean;
  canDepartImmediately: boolean;
  canPay: boolean;
  canCheckPaymentStatus: boolean;
  canCancel: boolean;
  canTrackRide: boolean;
  canLeaveFeedback: boolean;
  canViewReceipt: boolean;
}

export function getBookingActionPermissions(
  booking: RideBookingDto,
  payment: PassengerPaymentDto | undefined,
  nowMs: number = Date.now(),
): BookingActionPermissions {
  const expired =
    booking.status === "EXPIRED" ||
    booking.currentUserMemberStatus === "EXPIRED" ||
    isReservationExpired(booking, nowMs);
  const memberActive =
    booking.currentUserMemberStatus === "RESERVED" ||
    booking.currentUserMemberStatus === "ACCEPTED" ||
    booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED";
  const memberUnaccepted =
    booking.currentUserMemberStatus === "RESERVED" ||
    booking.currentUserMemberStatus === "REACCEPTANCE_REQUIRED";
  const hasCapturedPayment =
    payment?.status === "CAPTURED" ||
    payment?.status === "PARTIALLY_REFUNDED" ||
    payment?.status === "REFUNDED";

  const awaitingStage =
    !expired &&
    (booking.status === "AWAITING_ACCEPTANCE" || booking.status === "AWAITING_PAYMENT");

  const isTerminal =
    expired ||
    booking.status === "IN_PROGRESS" ||
    booking.status === "COMPLETED" ||
    booking.status === "CANCELLED" ||
    booking.currentUserMemberStatus === "CANCELLED" ||
    booking.currentUserMemberStatus === "DECLINED";

  return {
    canAcceptQuote: awaitingStage && memberUnaccepted,
    canDeclineQuote: awaitingStage && memberUnaccepted,
    canDepartImmediately:
      awaitingStage &&
      memberActive &&
      booking.departureMode === "WAIT_FOR_MORE" &&
      booking.totalSeatsUsed < booking.maxSeats &&
      booking.activeMemberCount >= 2,
    canPay:
      !expired &&
      booking.status === "AWAITING_PAYMENT" &&
      booking.currentUserMemberStatus === "ACCEPTED" &&
      booking.currentUserSummary.acceptedQuoteVersion === booking.quoteVersion &&
      !hasCapturedPayment,
    canCheckPaymentStatus:
      !expired &&
      Boolean(payment && (payment.status === "CREATED" || payment.status === "AUTHORIZED")),
    canCancel: !isTerminal && memberActive,
    canTrackRide:
      memberActive &&
      (booking.status === "DRIVER_ASSIGNED" ||
        booking.status === "PICKUP" ||
        booking.status === "IN_PROGRESS"),
    canLeaveFeedback: booking.status === "COMPLETED",
    canViewReceipt: Boolean(payment && hasCapturedPayment),
  };
}

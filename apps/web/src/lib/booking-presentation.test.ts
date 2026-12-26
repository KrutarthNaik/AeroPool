import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PassengerPaymentDto, RideBookingDto } from "@aeropool/shared";
import {
  categorizeBooking,
  filterAndSortBookings,
  formatBookingReference,
  getBookingActionPermissions,
  getBookingCounts,
  getBookingStatusPresentation,
  getMemberConfirmationLabel,
  getPaymentAndRefundPresentation,
} from "./booking-presentation.js";

const NOW = Date.parse("2026-12-24T10:00:00.000Z");

function makeBooking(overrides: Partial<RideBookingDto> = {}): RideBookingDto {
  return {
    id: "bkg_test_123456",
    status: "AWAITING_ACCEPTANCE",
    departureMode: "WAIT_FOR_MORE",
    airportCode: "BOM",
    pickupTerminal: "T2",
    crossTerminal: false,
    vehicleCategory: "SEDAN",
    vehicleLabel: "Premium Sedan",
    quoteVersion: 1,
    plannedPickupAt: "2026-12-24T12:00:00.000Z",
    waitDeadlineAt: "2026-12-24T10:30:00.000Z",
    reservationExpiresAt: "2026-12-24T10:30:00.000Z",
    totalSeatsUsed: 3,
    maxSeats: 3,
    totalLuggageUnits: 3,
    maxLuggageUnits: 4,
    totalDistanceMeters: 12000,
    totalDurationSeconds: 1800,
    quotedGroupFarePaise: 90000,
    baseFarePaise: 24000,
    pickupChargePaise: 12000,
    tollPaise: 4500,
    distanceChargePaise: 39500,
    timeChargePaise: 10000,
    platformCommissionBps: 1800,
    platformCommissionPaise: 16200,
    driverPayoutPaise: 73800,
    activeMemberCount: 3,
    acceptedMemberCount: 1,
    reacceptanceRequiredCount: 0,
    cancellationReason: null,
    currentUserTripId: "trip_1",
    currentUserMemberStatus: "RESERVED",
    currentUserSummary: {
      isCurrentUser: true,
      status: "RESERVED",
      verificationStatus: "VERIFIED",
      generalArea: "Bandra West, Mumbai",
      terminalCode: "T2",
      seatCount: 1,
      luggageCount: 1,
      dropOffOrder: 1,
      estimatedWaitingMinutes: 10,
      additionalTravelMinutes: 5,
      acceptedQuoteVersion: null,
      quoteLockedAt: null,
      preferredPaymentMethod: "UPI",
      paymentStatus: "NOT_YET_DUE",
      paymentDueAt: null,
      paidAt: null,
      cashMarkedPaidByPassengerAt: null,
      cashConfirmedByDriverAt: null,
      cashReceiptNumber: null,
      noShowAt: null,
      fareBreakdown: {
        baseAndPickupSharePaise: 12000,
        sharedSegmentsPaise: 13000,
        exclusiveDetourPaise: 3500,
        tollSharePaise: 1500,
        totalFarePaise: 30000,
        soloFarePaise: 55000,
        savingsPaise: 25000,
        savingsPercent: 45.5,
        segments: [],
      },
    },
    members: [],
    createdAt: "2026-12-24T09:50:00.000Z",
    updatedAt: "2026-12-24T09:55:00.000Z",
    ...overrides,
  };
}

function makePayment(overrides: Partial<PassengerPaymentDto> = {}): PassengerPaymentDto {
  return {
    id: "pay_1",
    rideBookingId: "bkg_test_123456",
    bookingMemberId: "mem_1",
    quoteVersion: 1,
    providerMode: "mock",
    status: "CAPTURED",
    currency: "INR",
    amountPaise: 30000,
    platformCommissionPaise: 5400,
    driverPayoutSharePaise: 24600,
    refundedAmountPaise: 0,
    razorpayOrderId: "order_1",
    razorpayPaymentId: "rzp_pay_1",
    paymentMethod: "upi",
    paymentMethodHint: "pa***@okaxis",
    receiptNumber: "AP-BOM-01",
    failureCode: null,
    failureReason: null,
    expiresAt: "2026-12-24T10:30:00.000Z",
    capturedAt: "2026-12-24T09:58:00.000Z",
    createdAt: "2026-12-24T09:57:00.000Z",
    refunds: [],
    ...overrides,
  };
}

describe("@aeropool/web booking presentation helpers", () => {
  it("formats readable booking references", () => {
    assert.equal(formatBookingReference("cmy1drb22000fkpjchtl3ezx8"), "AP-L3EZX8");
  });

  it("displays 'Waiting for passenger confirmation' when all seats are allocated (3/3)", () => {
    const full = makeBooking({
      status: "AWAITING_ACCEPTANCE",
      departureMode: "WAIT_FOR_MORE",
      totalSeatsUsed: 3,
      maxSeats: 3,
    });
    const pres = getBookingStatusPresentation(full, NOW);
    assert.equal(pres.label, "Waiting for passenger confirmation");
    assert.equal(pres.capacityNote, "Vehicle full · all seats allocated");
    assert.equal(getBookingActionPermissions(full, undefined, NOW).canDepartImmediately, false);
  });

  it("categorizes, counts, and sorts all 6 tabs accurately including auto-expired quotes", () => {
    const bookings = [
      makeBooking({ id: "b_cur_late", status: "AWAITING_PAYMENT", plannedPickupAt: "2026-12-24T15:00:00.000Z" }),
      makeBooking({ id: "b_cur_soon", status: "AWAITING_ACCEPTANCE", plannedPickupAt: "2026-12-24T11:30:00.000Z" }),
      makeBooking({ id: "b_live", status: "PICKUP", currentUserMemberStatus: "ACCEPTED", plannedPickupAt: "2026-12-24T10:15:00.000Z" }),
      makeBooking({ id: "b_comp_old", status: "COMPLETED", currentUserMemberStatus: "ACCEPTED", updatedAt: "2026-12-22T09:00:00.000Z" }),
      makeBooking({ id: "b_comp_new", status: "COMPLETED", currentUserMemberStatus: "ACCEPTED", updatedAt: "2026-12-24T08:00:00.000Z" }),
      makeBooking({ id: "b_cancel", status: "CANCELLED", currentUserMemberStatus: "CANCELLED" }),
      makeBooking({ id: "b_declined", status: "AWAITING_ACCEPTANCE", currentUserMemberStatus: "DECLINED" }),
      makeBooking({ id: "b_stale_exp", status: "AWAITING_ACCEPTANCE", reservationExpiresAt: "2026-12-24T09:59:00.000Z" }),
    ];

    const counts = getBookingCounts(bookings, NOW);
    assert.deepEqual(counts, {
      all: 8,
      current: 2,
      live: 1,
      completed: 2,
      cancelled: 1,
      expired_declined: 2,
    });
    assert.equal(categorizeBooking(bookings[7]!, NOW), "expired_declined");
    assert.deepEqual(
      filterAndSortBookings(bookings, "current", NOW).map((b) => b.id),
      ["b_cur_soon", "b_cur_late"],
    );
    assert.deepEqual(
      filterAndSortBookings(bookings, "completed", NOW).map((b) => b.id),
      ["b_comp_new", "b_comp_old"],
    );
  });

  it("distinguishes refund statuses accurately (Not Applicable, Initiated, Processing, Successful, Failed)", () => {
    const b = makeBooking({ status: "CANCELLED", currentUserMemberStatus: "CANCELLED" });
    assert.equal(getPaymentAndRefundPresentation(b, undefined).refundLabel, "Not Applicable");

    assert.equal(
      getPaymentAndRefundPresentation(
        b,
        makePayment({
          refunds: [
            {
              id: "r1",
              paymentId: "pay_1",
              rideBookingId: b.id,
              providerMode: "sandbox",
              status: "INITIATED",
              amountPaise: 30000,
              cancellationFeePaise: 0,
              reason: "Cancelled",
              razorpayRefundId: null,
              failureReason: null,
              processedAt: null,
              createdAt: "2026-12-24T10:00:00.000Z",
            },
          ],
        }),
      ).refundLabel,
      "Refund Initiated",
    );

    assert.equal(
      getPaymentAndRefundPresentation(
        b,
        makePayment({
          refunds: [
            {
              id: "r2",
              paymentId: "pay_1",
              rideBookingId: b.id,
              providerMode: "sandbox",
              status: "INITIATED",
              amountPaise: 30000,
              cancellationFeePaise: 0,
              reason: "Cancelled",
              razorpayRefundId: "rfnd_123",
              failureReason: null,
              processedAt: null,
              createdAt: "2026-12-24T10:00:00.000Z",
            },
          ],
        }),
      ).refundLabel,
      "Refund Processing",
    );

    assert.equal(
      getPaymentAndRefundPresentation(
        b,
        makePayment({
          status: "REFUNDED",
          refundedAmountPaise: 30000,
          refunds: [
            {
              id: "r3",
              paymentId: "pay_1",
              rideBookingId: b.id,
              providerMode: "mock",
              status: "PROCESSED",
              amountPaise: 30000,
              cancellationFeePaise: 0,
              reason: "Cancelled",
              razorpayRefundId: "rfnd_mock",
              failureReason: null,
              processedAt: "2026-12-24T10:00:00.000Z",
              createdAt: "2026-12-24T10:00:00.000Z",
            },
          ],
        }),
      ).refundLabel,
      "Refund Successful",
    );

    assert.equal(
      getPaymentAndRefundPresentation(
        b,
        makePayment({
          refunds: [
            {
              id: "r4",
              paymentId: "pay_1",
              rideBookingId: b.id,
              providerMode: "sandbox",
              status: "FAILED",
              amountPaise: 30000,
              cancellationFeePaise: 0,
              reason: "Cancelled",
              razorpayRefundId: null,
              failureReason: "Bank timeout",
              processedAt: null,
              createdAt: "2026-12-24T10:00:00.000Z",
            },
          ],
        }),
      ).refundLabel,
      "Refund Failed",
    );
  });

  it("enforces contextual action rules on terminal, expired, accepted, and live bookings", () => {
    const cancelled = makeBooking({ status: "CANCELLED", currentUserMemberStatus: "CANCELLED" });
    const cancelledPerms = getBookingActionPermissions(cancelled, makePayment({ status: "REFUNDED" }), NOW);
    assert.equal(cancelledPerms.canAcceptQuote, false);
    assert.equal(cancelledPerms.canDeclineQuote, false);
    assert.equal(cancelledPerms.canCancel, false);
    assert.equal(cancelledPerms.canTrackRide, false);
    assert.equal(cancelledPerms.canViewReceipt, true);

    const live = makeBooking({ status: "PICKUP", currentUserMemberStatus: "ACCEPTED" });
    const livePerms = getBookingActionPermissions(live, makePayment(), NOW);
    assert.equal(livePerms.canTrackRide, true);
    assert.equal(livePerms.canCancel, true);
    assert.equal(livePerms.canDeclineQuote, false);
    assert.equal(getMemberConfirmationLabel(live, NOW).label, "Confirmed Passenger");

    const openWait = makeBooking({
      status: "AWAITING_ACCEPTANCE",
      departureMode: "WAIT_FOR_MORE",
      totalSeatsUsed: 2,
      maxSeats: 3,
      activeMemberCount: 2,
      currentUserMemberStatus: "ACCEPTED",
    });
    assert.equal(getBookingActionPermissions(openWait, undefined, NOW).canDepartImmediately, true);
    assert.equal(getBookingActionPermissions(openWait, undefined, NOW).canDeclineQuote, false);
  });

  it("displays all 7 post-ride UPI/Cash payment status labels and enforces drop-off payment gating", () => {
    const base = makeBooking({ status: "IN_PROGRESS", currentUserMemberStatus: "ACCEPTED" });
    const withStatus = (
      paymentStatus: RideBookingDto["currentUserSummary"]["paymentStatus"],
      droppedOffAt: string | null = "2026-12-24T10:00:00.000Z",
    ) =>
      makeBooking({
        ...base,
        currentUserSummary: {
          ...base.currentUserSummary,
          paymentStatus,
          droppedOffAt,
        },
      });

    assert.equal(
      getPaymentAndRefundPresentation(withStatus("NOT_YET_DUE", null), undefined).paymentLabel,
      "Payment Not Yet Due",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("AWAITING_PAYMENT"), undefined).paymentLabel,
      "Awaiting Payment",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("UPI_PENDING"), undefined).paymentLabel,
      "UPI Payment Pending",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("AWAITING_CASH_CONFIRMATION"), undefined).paymentLabel,
      "Awaiting Cash Confirmation",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("PAID_CASH"), undefined).paymentLabel,
      "Payment Successful",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("PAID_UPI"), undefined).paymentLabel,
      "Payment Successful",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("FAILED"), undefined).paymentLabel,
      "Payment Failed",
    );
    assert.equal(
      getPaymentAndRefundPresentation(withStatus("DISPUTED"), undefined).paymentLabel,
      "Payment Disputed",
    );

    // Before individual drop-off, neither UPI nor Cash actions are enabled
    const beforeDrop = getBookingActionPermissions(withStatus("NOT_YET_DUE", null), undefined, NOW);
    assert.equal(beforeDrop.canPay, false);
    assert.equal(beforeDrop.canMarkCashPaid, false);

    // Immediately after individual drop-off (while ride is still IN_PROGRESS), both open
    const afterDrop = getBookingActionPermissions(withStatus("AWAITING_PAYMENT"), undefined, NOW);
    assert.equal(afterDrop.canPay, true);
    assert.equal(afterDrop.canMarkCashPaid, true);
    assert.equal(afterDrop.canDisputePayment, true);

    // Once PAID_CASH, switching/paying again is blocked and receipt is viewable
    const paidCash = getBookingActionPermissions(withStatus("PAID_CASH"), undefined, NOW);
    assert.equal(paidCash.canPay, false);
    assert.equal(paidCash.canMarkCashPaid, false);
    assert.equal(paidCash.canSwitchPaymentMethod, false);
    assert.equal(paidCash.canViewReceipt, true);
  });
});

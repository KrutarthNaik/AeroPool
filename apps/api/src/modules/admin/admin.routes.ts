import {
  AdminAeroShieldQuerySchema,
  AdminAirportZonesQuerySchema,
  AdminAnalyticsQuerySchema,
  AdminAuditLogsQuerySchema,
  AdminCancelRideSchema,
  AdminDismissAnomalySchema,
  AdminDisputesQuerySchema,
  AdminEmergencyActionSchema,
  AdminMarkCommissionSettledSchema,
  AdminUnpaidReviewSchema,
  AdminIncidentsQuerySchema,
  AdminInitiateRefundSchema,
  AdminLiveDriversQuerySchema,
  AdminRidesQuerySchema,
  AdminSafetyRefundReviewSchema,
  AdminUpdateSafetyIncidentSchema,
  AdminUpdateVehicleSchema,
  AdminVehiclesQuerySchema,
  AdminVerificationsQuerySchema,
  CreateAirportZoneSchema,
  CreatePaymentDisputeSchema,
  ResolvePaymentDisputeSchema,
  ReviewGenderEligibilitySchema,
  ReviewRestrictionAppealSchema,
  ReviewTripCompanionSchema,
  ReviewVerificationSchema,
  SuspendUserSchema,
  UpdateAirportZoneSchema,
  UpdateDriverRouteAccountSchema,
  UpdatePricingRuleSchema,
  UpdateSosAlertStatusSchema,
  type VehicleCategory,
} from "@aeropool/shared";
import { Router, type Request } from "express";
import type { BookingPricingConfig } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AeroShieldService } from "../aeroshield/aeroshield.service.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { DriverDispatchService } from "../driver/dispatch.service.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { PaymentsService } from "../payments/payments.service.js";
import type { RideBookingsService } from "../rides/bookings.service.js";
import type { SafetyTrackingService } from "../safety/safety.service.js";
import type { AdminOperationsRepository } from "./admin.repository.js";

const VEHICLE_CATEGORY_SET = new Set<string>(["SEDAN", "SUV", "XL_VAN"]);

export function createAdminRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  dispatchService?: DriverDispatchService,
  paymentsService?: PaymentsService,
  safetyService?: SafetyTrackingService,
  notificationsService?: NotificationsService,
  adminOpsRepository?: AdminOperationsRepository,
  bookingPricingConfig?: BookingPricingConfig,
  bookingsService?: RideBookingsService,
  aeroShieldService?: AeroShieldService,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(repository, resolver);

  router.use(requireAuth, requireRole("ADMIN"));

  async function audit(
    req: Request,
    action: string,
    entityType: string,
    entityId: string,
    reason?: string | null,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    if (!adminOpsRepository || !req.aeroAuth) return;
    await adminOpsRepository
      .recordAuditLog({
        adminUserId: req.aeroAuth.user.id,
        adminEmail: req.aeroAuth.user.email,
        action,
        entityType,
        entityId,
        reason: reason ?? null,
        metadata: metadata ?? null,
      })
      .catch(() => undefined);
  }

  function requireOpsRepo(): AdminOperationsRepository {
    if (!adminOpsRepository) {
      throw new AppError("Admin operations repository unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
    return adminOpsRepository;
  }

  router.get("/dashboard", async (req, res, next) => {
    try {
      const dashboard = await repository.getAdminDashboard(req.aeroAuth!.user);
      res.status(200).json(dashboard);
    } catch (error) {
      next(error);
    }
  });

  router.get("/analytics", async (req, res, next) => {
    try {
      const query = parseBody(AdminAnalyticsQuerySchema, req.query);
      const analytics = await requireOpsRepo().getBusinessAnalytics(query);
      res.status(200).json(analytics);
    } catch (error) {
      next(error);
    }
  });

  router.get("/verifications", async (req, res, next) => {
    try {
      const query = parseBody(AdminVerificationsQuerySchema, req.query);
      const result = await requireOpsRepo().listVerifications(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/verifications/passenger/:passengerProfileId", async (req, res, next) => {
    try {
      const profileId = req.params.passengerProfileId;
      if (typeof profileId !== "string" || !profileId) {
        throw new AppError("Passenger profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewVerificationSchema, req.body);
      const status = await repository.reviewPassengerVerification(
        profileId,
        req.aeroAuth!.user.id,
        data,
      );
      await audit(
        req,
        `PASSENGER_VERIFICATION_${status}`,
        "PassengerVerification",
        profileId,
        data.rejectionReason ?? null,
      );
      res.status(200).json({ success: true, profileId, status });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/verifications/driver/:driverProfileId", async (req, res, next) => {
    try {
      const profileId = req.params.driverProfileId;
      if (typeof profileId !== "string" || !profileId) {
        throw new AppError("Driver profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewVerificationSchema, req.body);
      const status = await repository.reviewDriverVerification(
        profileId,
        req.aeroAuth!.user.id,
        data,
      );
      await audit(
        req,
        `DRIVER_VERIFICATION_${status}`,
        "DriverDocumentVerification",
        profileId,
        data.rejectionReason ?? null,
      );
      res.status(200).json({ success: true, profileId, status });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/users/:userId/suspension", async (req, res, next) => {
    try {
      const userId = req.params.userId;
      if (typeof userId !== "string" || !userId) {
        throw new AppError("User ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(SuspendUserSchema, req.body);
      const updated = await requireOpsRepo().setUserSuspension(
        userId,
        req.aeroAuth!.user.id,
        data.suspended,
      );
      await audit(
        req,
        data.suspended ? "USER_SUSPENDED" : "USER_REACTIVATED",
        "User",
        userId,
        data.reason,
        { role: updated.role, isActive: updated.isActive },
      );
      res.status(200).json({ success: true, ...updated });
    } catch (error) {
      next(error);
    }
  });

  router.get("/vehicles", async (req, res, next) => {
    try {
      const query = parseBody(AdminVehiclesQuerySchema, req.query);
      const result = await requireOpsRepo().listVehicles(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/vehicles/:driverProfileId", async (req, res, next) => {
    try {
      const driverProfileId = req.params.driverProfileId;
      if (typeof driverProfileId !== "string" || !driverProfileId) {
        throw new AppError("Driver profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminUpdateVehicleSchema, req.body);
      const vehicle = await requireOpsRepo().updateVehicleAndDocs(
        driverProfileId,
        req.aeroAuth!.user.id,
        data,
      );
      await audit(req, "VEHICLE_UPDATED", "DriverProfile", driverProfileId, data.reason, {
        vehicleCategory: vehicle.vehicleCategory,
        seatCapacity: vehicle.seatCapacity,
        luggageCapacity: vehicle.luggageCapacity,
        verificationStatus: vehicle.verificationStatus,
      });
      res.status(200).json({ success: true, vehicle });
    } catch (error) {
      next(error);
    }
  });

  router.get("/airports/zones", async (req, res, next) => {
    try {
      const query = parseBody(AdminAirportZonesQuerySchema, req.query);
      const result = await requireOpsRepo().listAirportZones(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/airports/zones", async (req, res, next) => {
    try {
      const data = parseBody(CreateAirportZoneSchema, req.body);
      const zone = await requireOpsRepo().createAirportZone(data);
      await audit(
        req,
        "AIRPORT_ZONE_CREATED",
        "AirportZone",
        zone.id,
        `Created ${zone.airportCode} ${zone.terminalCode}`,
        { airportCode: zone.airportCode, terminalCode: zone.terminalCode, isActive: zone.isActive },
      );
      res.status(201).json({ success: true, zone });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/airports/zones/:zoneId", async (req, res, next) => {
    try {
      const zoneId = req.params.zoneId;
      if (typeof zoneId !== "string" || !zoneId) {
        throw new AppError("Zone ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateAirportZoneSchema, req.body);
      const zone = await requireOpsRepo().updateAirportZone(zoneId, data);
      await audit(
        req,
        "AIRPORT_ZONE_UPDATED",
        "AirportZone",
        zone.id,
        `Updated ${zone.airportCode} ${zone.terminalCode}`,
        { isActive: zone.isActive, pickupZoneLabel: zone.pickupZoneLabel },
      );
      res.status(200).json({ success: true, zone });
    } catch (error) {
      next(error);
    }
  });

  router.get("/pricing-rules", async (_req, res, next) => {
    try {
      if (!bookingPricingConfig) {
        throw new AppError("Pricing configuration unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const rules = await requireOpsRepo().listPricingRules(bookingPricingConfig);
      res.status(200).json({ success: true, rules });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/pricing-rules/:vehicleCategory", async (req, res, next) => {
    try {
      const rawCat = req.params.vehicleCategory;
      if (typeof rawCat !== "string" || !VEHICLE_CATEGORY_SET.has(rawCat)) {
        throw new AppError(
          "Vehicle category must be SEDAN, SUV, or XL_VAN.",
          400,
          "VALIDATION_ERROR",
        );
      }
      const category = rawCat as VehicleCategory;
      const data = parseBody(UpdatePricingRuleSchema, req.body);
      const rule = await requireOpsRepo().upsertPricingRule(category, req.aeroAuth!.user.id, {
        baseFarePaise: data.baseFarePaise,
        perKmPaise: data.perKmPaise,
        perMinutePaise: data.perMinutePaise,
        airportPickupChargePaise: data.airportPickupChargePaise,
        tollEstimatePaise: data.tollEstimatePaise,
        platformCommissionBps: data.platformCommissionBps,
        minSavingsBps: data.minSavingsBps,
        reservationTtlMinutes: data.reservationTtlMinutes,
      });
      bookingsService?.applyPricingRule(rule);
      await audit(req, "PRICING_RULE_UPDATED", "PricingRuleConfig", category, data.reason, {
        baseFarePaise: rule.baseFarePaise,
        perKmPaise: rule.perKmPaise,
        platformCommissionBps: rule.platformCommissionBps,
      });
      res.status(200).json({ success: true, rule });
    } catch (error) {
      next(error);
    }
  });

  router.get("/rides", async (req, res, next) => {
    try {
      const query = parseBody(AdminRidesQuerySchema, req.query);
      const result = await requireOpsRepo().listRidesMonitor(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.get("/drivers/live", async (req, res, next) => {
    try {
      const query = parseBody(AdminLiveDriversQuerySchema, req.query);
      const result = await requireOpsRepo().listLiveDrivers(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/rides/:bookingId/cancel", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminCancelRideSchema, req.body);
      const cancelled = await requireOpsRepo().adminCancelRideBooking(bookingId, data.reason);

      const refunds: Array<{ id: string; status: string; amountPaise: number }> = [];
      if (paymentsService) {
        for (const paymentId of cancelled.capturedPaymentIds) {
          const refund = await paymentsService
            .initiateRefund({
              paymentId,
              initiatedByUserId: req.aeroAuth!.user.id,
              reason: `Admin ride cancellation: ${data.reason}`,
              idempotencyKey: `admin_cancel_${paymentId}`,
              suppressGatewayThrow: true,
            })
            .catch(() => null);
          if (refund) {
            refunds.push({
              id: refund.id,
              status: refund.status,
              amountPaise: refund.amountPaise,
            });
          }
        }
      }

      if (safetyService) {
        await safetyService.stopTrackingForRide(bookingId, "ADMIN_CANCELLED").catch(() => undefined);
        if (notificationsService) {
          const userIds = await safetyService.getParticipantUserIds(bookingId).catch(() => []);
          if (userIds.length > 0) {
            void notificationsService
              .notifyUsers({
                userIds,
                rideBookingId: bookingId,
                eventType: "RIDE_CANCELLED",
                title: "Ride cancelled by operations",
                body:
                  refunds.length > 0
                    ? `Cancelled: ${data.reason}. Eligible refund initiated.`
                    : `Cancelled: ${data.reason}.`,
                dedupeKey: `admin_cancel:${bookingId}`,
                url: "/passenger",
              })
              .catch(() => undefined);
          }
        }
      }

      await audit(req, "RIDE_CANCELLED_BY_ADMIN", "RideBooking", bookingId, data.reason, {
        refundCount: refunds.length,
      });

      res.status(200).json({ success: true, ...cancelled, refunds });
    } catch (error) {
      next(error);
    }
  });

  router.post("/dispatch/reassign-timeouts", async (req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const result = await dispatchService.reassignTimedOutOffers();
      await audit(
        req,
        "DISPATCH_REASSIGN_TIMEOUTS",
        "DriverAssignment",
        "batch",
        `Expired: ${result.expiredBookings}`,
        { expiredBookings: result.expiredBookings, reassignedCount: result.reassignedOffers.length },
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/dispatch/:bookingId", async (req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const result = await dispatchService.dispatchBooking(bookingId);
      if (result.assigned && result.offer && notificationsService) {
        const offer = result.offer;
        void notificationsService
          .resolveDriverUserId(offer.driverProfileId)
          .then((driverUserId) => {
            if (!driverUserId) return;
            return notificationsService.notifyUsers({
              userIds: [driverUserId],
              rideBookingId: bookingId,
              eventType: "RIDE_REQUEST",
              title: `New ride offer — BOM ${offer.pickupTerminal}`,
              body: `${offer.passengerCount} passenger(s) · Accept before the offer expires.`,
              dedupeKey: `driver_offer:${offer.id}`,
              url: "/driver",
            });
          })
          .catch(() => undefined);
      }
      await audit(req, "DRIVER_DISPATCH_TRIGGERED", "RideBooking", bookingId, null, {
        assigned: result.assigned,
        reason: result.reason ?? null,
      });
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.get("/payments/reconciliation", async (_req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const reconciliation = await paymentsService.getAdminReconciliation();
      res.status(200).json(reconciliation);
    } catch (error) {
      next(error);
    }
  });

  router.post("/payments/expire-timeouts", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const result = await paymentsService.expirePaymentTimeouts();
      await audit(req, "PAYMENT_TIMEOUTS_EXPIRED", "PassengerPayment", "batch", null, {
        expiredCapturedPayments: result.expiredCapturedPayments,
        refundCount: result.refunds.length,
      });
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/payments/:paymentId/refund", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const paymentId = req.params.paymentId;
      if (typeof paymentId !== "string" || !paymentId) {
        throw new AppError("Payment ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminInitiateRefundSchema, req.body);
      const refund = await paymentsService.initiateRefund({
        paymentId,
        initiatedByUserId: req.aeroAuth!.user.id,
        amountPaise: data.amountPaise,
        reason: data.reason,
        idempotencyKey: `admin_${paymentId}_${data.amountPaise ?? "full"}_${data.reason.slice(0, 24)}`,
      });
      await audit(req, "PAYMENT_REFUND_INITIATED", "PassengerPayment", paymentId, data.reason, {
        refundId: refund.id,
        amountPaise: refund.amountPaise,
        status: refund.status,
      });
      res.status(200).json({ success: true, refund });
    } catch (error) {
      next(error);
    }
  });

  router.post("/payments/settlements/:assignmentId/settle", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const assignmentId = req.params.assignmentId;
      if (typeof assignmentId !== "string" || !assignmentId) {
        throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      }
      const settlement = await paymentsService.settleDriverAssignment(assignmentId);
      await audit(req, "DRIVER_SETTLEMENT_TRIGGERED", "DriverSettlement", assignmentId, null, {
        status: settlement.status,
        driverPayoutPaise: settlement.driverPayoutPaise,
      });
      res.status(200).json({ success: true, settlement });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/payments/settlements/:assignmentId/mark-commission-settled",
    async (req, res, next) => {
      try {
        if (!paymentsService) {
          throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
        }
        const assignmentId = req.params.assignmentId;
        if (typeof assignmentId !== "string" || !assignmentId) {
          throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
        }
        const data = parseBody(AdminMarkCommissionSettledSchema, req.body);
        const settlement = await paymentsService.markCommissionSettled({
          assignmentId,
          adminUserId: req.aeroAuth!.user.id,
          adminEmail: req.aeroAuth!.user.email,
          notes: data.notes,
        });
        res.status(200).json({ success: true, settlement });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch("/payments/members/:bookingMemberId/unpaid-review", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const bookingMemberId = req.params.bookingMemberId;
      if (typeof bookingMemberId !== "string" || !bookingMemberId) {
        throw new AppError("Booking member ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminUnpaidReviewSchema, req.body);
      await paymentsService.updateMemberUnpaidReview({
        bookingMemberId,
        status: data.status,
        notes: data.notes,
        adminUserId: req.aeroAuth!.user.id,
        adminEmail: req.aeroAuth!.user.email,
      });
      res.status(200).json({ success: true, bookingMemberId, status: data.status });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/drivers/:driverProfileId/route-account", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const driverProfileId = req.params.driverProfileId;
      if (typeof driverProfileId !== "string" || !driverProfileId) {
        throw new AppError("Driver profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateDriverRouteAccountSchema, req.body);
      await paymentsService.updateDriverRouteAccount(
        driverProfileId,
        data.razorpayAccountId,
        data.approved,
      );
      await audit(
        req,
        "DRIVER_ROUTE_ACCOUNT_UPDATED",
        "DriverProfile",
        driverProfileId,
        null,
        { approved: data.approved },
      );
      res.status(200).json({
        success: true,
        driverProfileId,
        razorpayAccountId: data.razorpayAccountId,
        approved: data.approved,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/disputes", async (req, res, next) => {
    try {
      const query = parseBody(AdminDisputesQuerySchema, req.query);
      const result = await requireOpsRepo().listDisputes(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/disputes", async (req, res, next) => {
    try {
      const data = parseBody(CreatePaymentDisputeSchema, req.body);
      const dispute = await requireOpsRepo().createDispute({
        paymentId: data.paymentId,
        reason: data.reason,
        openedByUserId: req.aeroAuth!.user.id,
      });
      await audit(req, "PAYMENT_DISPUTE_OPENED", "PaymentDispute", dispute.id, data.reason, {
        paymentId: dispute.paymentId,
      });
      res.status(201).json({ success: true, dispute });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/disputes/:disputeId", async (req, res, next) => {
    try {
      const disputeId = req.params.disputeId;
      if (typeof disputeId !== "string" || !disputeId) {
        throw new AppError("Dispute ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ResolvePaymentDisputeSchema, req.body);
      const ops = requireOpsRepo();

      let refund = null;
      if (data.status === "RESOLVED_REFUNDED" && data.issueRefundAmountPaise && paymentsService) {
        const list = await ops.listDisputes({ page: 1, pageSize: 50, search: disputeId });
        const target = list.items.find((d) => d.id === disputeId);
        if (!target) {
          throw new AppError("Payment dispute not found.", 404, "NOT_FOUND");
        }
        if (!target.paymentId) {
          throw new AppError(
            "Cash disputes do not have a Razorpay payment ID to refund electronically.",
            409,
            "REFUND_NOT_ELIGIBLE",
          );
        }
        refund = await paymentsService.initiateRefund({
          paymentId: target.paymentId,
          initiatedByUserId: req.aeroAuth!.user.id,
          amountPaise: data.issueRefundAmountPaise,
          reason: `Dispute ${disputeId}: ${data.resolutionNotes}`,
          idempotencyKey: `dispute_${disputeId}_${data.issueRefundAmountPaise}`,
        });
      }

      const dispute = await ops.resolveDispute(disputeId, req.aeroAuth!.user.id, {
        status: data.status,
        resolutionNotes: data.resolutionNotes,
        memberPaymentResolution: data.memberPaymentResolution,
      });
      await audit(
        req,
        `PAYMENT_DISPUTE_${data.status}`,
        "PaymentDispute",
        disputeId,
        data.resolutionNotes,
        { refundId: refund?.id ?? null, refundAmountPaise: refund?.amountPaise ?? null },
      );
      res.status(200).json({ success: true, dispute, refund });
    } catch (error) {
      next(error);
    }
  });

  router.get("/incidents", async (req, res, next) => {
    try {
      const query = parseBody(AdminIncidentsQuerySchema, req.query);
      const result = await requireOpsRepo().listIncidents(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.get("/safety/overview", async (_req, res, next) => {
    try {
      if (!safetyService) {
        throw new AppError("Safety service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const overview = await safetyService.getAdminSafetyOverview();
      res.status(200).json(overview);
    } catch (error) {
      next(error);
    }
  });

  router.post("/notifications/ride-reminders/:bookingId", async (req, res, next) => {
    try {
      if (!safetyService || !notificationsService) {
        throw new AppError("Notifications service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const userIds = await safetyService.getParticipantUserIds(bookingId);
      if (userIds.length === 0) {
        throw new AppError("No active participants found for booking.", 404, "BOOKING_NOT_FOUND");
      }
      const hourBucket = new Date().toISOString().slice(0, 13);
      const sent = await notificationsService.notifyUsers({
        userIds,
        rideBookingId: bookingId,
        eventType: "RIDE_REMINDER",
        title: "Upcoming AeroPool pickup reminder",
        body: "Please check your live ride details and head to the Mumbai Airport pickup zone on time.",
        dedupeKey: `ride_reminder:${bookingId}:${hourBucket}`,
        url: "/passenger",
      });
      await audit(req, "RIDE_REMINDER_SENT", "RideBooking", bookingId, null, {
        notifiedCount: sent.length,
      });
      res.status(200).json({ success: true, notifiedCount: sent.length, notifications: sent });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/safety/sos/:alertId", async (req, res, next) => {
    try {
      if (!safetyService) {
        throw new AppError("Safety service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const alertId = req.params.alertId;
      if (typeof alertId !== "string" || !alertId) {
        throw new AppError("Alert ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateSosAlertStatusSchema, req.body);
      const alert = await safetyService.updateSosAlertStatus(
        alertId,
        data.status,
        req.aeroAuth!.user.id,
      );
      await audit(req, `SOS_ALERT_${data.status}`, "SafetySosAlert", alertId, null);
      res.status(200).json({ success: true, alert });
    } catch (error) {
      next(error);
    }
  });

  router.get("/audit-logs", async (req, res, next) => {
    try {
      const query = parseBody(AdminAuditLogsQuerySchema, req.query);
      const result = await requireOpsRepo().listAuditLogs(query);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  // -------------------------------------------------------------------------
  // AeroShield Admin Safety Control Center
  // -------------------------------------------------------------------------
  function requireAeroShield(): AeroShieldService {
    if (!aeroShieldService) {
      throw new AppError("AeroShield service unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
    return aeroShieldService;
  }

  router.get("/aeroshield/control-center", async (req, res, next) => {
    try {
      const query = parseBody(AdminAeroShieldQuerySchema, req.query);
      const data = await requireAeroShield().getAdminControlCenter(query);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get("/aeroshield/incidents/:incidentId/detail", async (req, res, next) => {
    try {
      const incidentId = req.params.incidentId;
      if (typeof incidentId !== "string" || !incidentId) {
        throw new AppError("Incident ID is required.", 400, "VALIDATION_ERROR");
      }
      const detail = await requireAeroShield().getAdminEmergencyIncidentDetail(incidentId);
      await audit(
        req,
        "ADMIN_EMERGENCY_DOSSIER_VIEWED",
        "SafetySosAlert",
        incidentId,
        "Admin opened emergency incident dossier & live map",
      );
      res.status(200).json({ success: true, detail });
    } catch (error) {
      next(error);
    }
  });

  router.post("/aeroshield/incidents/:incidentId/actions", async (req, res, next) => {
    try {
      const incidentId = req.params.incidentId;
      if (typeof incidentId !== "string" || !incidentId) {
        throw new AppError("Incident ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminEmergencyActionSchema, req.body);
      const detail = await requireAeroShield().handleAdminEmergencyAction(
        incidentId,
        req.aeroAuth!.user.id,
        data,
      );
      await audit(
        req,
        `ADMIN_EMERGENCY_${data.action}`,
        "SafetySosAlert",
        incidentId,
        data.note ?? null,
        { action: data.action, severity: data.severity ?? null },
      );
      res.status(200).json({ success: true, detail });
    } catch (error) {
      next(error);
    }
  });

  router.post("/aeroshield/escalations/run", async (req, res, next) => {
    try {
      const escalatedCount = await requireAeroShield().runSosEscalationCheck();
      await audit(
        req,
        "AEROSHIELD_ESCALATION_SWEEP",
        "SafetySosAlert",
        "system",
        `Escalated ${escalatedCount} unacknowledged SOS alert(s)`,
      );
      res.status(200).json({ success: true, escalatedCount });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/aeroshield/anomalies/:anomalyId/dismiss", async (req, res, next) => {
    try {
      const anomalyId = req.params.anomalyId;
      if (typeof anomalyId !== "string" || !anomalyId) {
        throw new AppError("Anomaly ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminDismissAnomalySchema, req.body);
      const anomaly = await requireAeroShield().dismissAnomalyAlert(
        anomalyId,
        req.aeroAuth!.user.id,
        data.resolution,
        data.note,
      );
      await audit(
        req,
        `ANOMALY_${data.resolution}`,
        "SafetyAnomalyAlert",
        anomalyId,
        data.note,
      );
      res.status(200).json({ success: true, anomaly });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/aeroshield/incidents/:incidentId", async (req, res, next) => {
    try {
      const incidentId = req.params.incidentId;
      if (typeof incidentId !== "string" || !incidentId) {
        throw new AppError("Incident ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminUpdateSafetyIncidentSchema, req.body);
      const incident = await requireAeroShield().updateAdminIncident(
        incidentId,
        req.aeroAuth!.user.id,
        data,
      );
      await audit(
        req,
        "AEROSHIELD_INCIDENT_UPDATED",
        "SafetySosAlert",
        incidentId,
        data.escalationNote ?? null,
        { status: data.status, severity: data.severity },
      );
      res.status(200).json({ success: true, incident });
    } catch (error) {
      next(error);
    }
  });

  router.post("/aeroshield/incidents/:incidentId/refund-review", async (req, res, next) => {
    try {
      const incidentId = req.params.incidentId;
      if (typeof incidentId !== "string" || !incidentId) {
        throw new AppError("Incident ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminSafetyRefundReviewSchema, req.body);
      const incident = await requireAeroShield().reviewSafetyRefund(
        incidentId,
        req.aeroAuth!.user.id,
        data,
      );
      await audit(
        req,
        `AEROSHIELD_REFUND_${data.decision}`,
        "SafetySosAlert",
        incidentId,
        data.notes,
        { refundAmountPaise: data.refundAmountPaise ?? null },
      );
      res.status(200).json({ success: true, incident });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/aeroshield/gender-eligibility/:userId", async (req, res, next) => {
    try {
      const targetUserId = req.params.userId;
      if (typeof targetUserId !== "string" || !targetUserId) {
        throw new AppError("User ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewGenderEligibilitySchema, req.body);
      const updated = await requireAeroShield().reviewGenderEligibility(
        targetUserId,
        data.status,
        data.notes,
      );
      await audit(
        req,
        `GENDER_ELIGIBILITY_${data.status}`,
        "User",
        targetUserId,
        data.notes ?? null,
      );
      res.status(200).json({
        success: true,
        userId: updated.userId,
        genderEligibilityStatus: updated.genderEligibilityStatus,
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/aeroshield/companions/:companionId", async (req, res, next) => {
    try {
      const companionId = req.params.companionId;
      if (typeof companionId !== "string" || !companionId) {
        throw new AppError("Companion ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewTripCompanionSchema, req.body);
      const companion = await requireAeroShield().reviewTripCompanion(
        companionId,
        req.aeroAuth!.user.id,
        data.status,
        data.rejectionReason,
      );
      await audit(
        req,
        `COMPANION_${data.status}`,
        "TripCompanion",
        companionId,
        data.rejectionReason ?? null,
      );
      res.status(200).json({ success: true, companion });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/aeroshield/appeals/:appealId", async (req, res, next) => {
    try {
      const appealId = req.params.appealId;
      if (typeof appealId !== "string" || !appealId) {
        throw new AppError("Appeal ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewRestrictionAppealSchema, req.body);
      const appeal = await requireAeroShield().reviewAppeal(
        appealId,
        req.aeroAuth!.user.id,
        data.status,
        data.resolutionNotes,
        Boolean(data.reactivateAccount),
      );
      await audit(
        req,
        `APPEAL_${data.status}`,
        "SafetyRestrictionAppeal",
        appealId,
        data.resolutionNotes,
        { reactivateAccount: Boolean(data.reactivateAccount) },
      );
      res.status(200).json({ success: true, appeal });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

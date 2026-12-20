import {
  computeLuggageUnits,
  type FareSegmentAllocationDto,
  type LuggageSize,
  type OperatorRateCardPaise,
  type PassengerFareBreakdownDto,
  type VehicleCategory,
} from "@aeropool/shared";
import { selectSmallestVehicle } from "../matching/matching.engine.js";

export interface FareStopLegInput {
  tripRequestId: string;
  generalArea: string;
  seatCount: number;
  luggageCount: number;
  luggageSize: LuggageSize;
  directDistanceMeters: number;
  directDurationSeconds: number;
  legDistanceMeters: number;
  legDurationSeconds: number;
}

export interface GroupFareInput {
  vehicleCategory: VehicleCategory;
  orderedStops: FareStopLegInput[];
  rateCards: Record<VehicleCategory, OperatorRateCardPaise>;
  platformCommissionBps: number;
  minSavingsBps: number;
  tollPaiseOverride?: number;
  enforceMinSavings?: boolean;
}

export interface GroupFareSuccess {
  valid: true;
  vehicleCategory: VehicleCategory;
  quotedGroupFarePaise: number;
  baseFarePaise: number;
  pickupChargePaise: number;
  tollPaise: number;
  distanceChargePaise: number;
  timeChargePaise: number;
  platformCommissionBps: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  memberBreakdowns: Map<string, PassengerFareBreakdownDto>;
}

export interface GroupFareFailure {
  valid: false;
  reason: string;
}

export type GroupFareResult = GroupFareSuccess | GroupFareFailure;

/**
 * Deterministic largest-remainder integer-paise allocator.
 * Guarantees that the returned integer shares ALWAYS sum EXACTLY to totalPaise
 * with zero floating-point drift (ties broken deterministically by index).
 */
export function allocateIntegerPaise(totalPaise: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const safeTotal = Math.round(totalPaise);
  const weightSum = weights.reduce((sum, w) => sum + Math.max(0, w), 0);

  if (weightSum <= 0) {
    const equalBase = Math.floor(safeTotal / weights.length);
    const rem = safeTotal - equalBase * weights.length;
    return weights.map((_, i) => equalBase + (i < rem ? 1 : 0));
  }

  const shares = weights.map((w, index) => {
    const exact = (safeTotal * Math.max(0, w)) / weightSum;
    const floored = Math.floor(exact);
    return { index, floored, remainder: exact - floored };
  });

  let remaining = safeTotal - shares.reduce((sum, s) => sum + s.floored, 0);
  const byRemainder = [...shares].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    return a.index - b.index;
  });

  const result = shares.map((s) => s.floored);
  for (let i = 0; i < remaining; i++) {
    const target = byRemainder[i % byRemainder.length]!;
    result[target.index] = result[target.index]! + 1;
  }

  return result;
}

export function calculateSoloFarePaise(
  rateCard: OperatorRateCardPaise,
  distanceMeters: number,
  durationSeconds: number,
  tollPaise: number,
): number {
  const distanceChargePaise = Math.round((Math.max(0, distanceMeters) * rateCard.perKmPaise) / 1000);
  const timeChargePaise = Math.round((Math.max(0, durationSeconds) * rateCard.perMinPaise) / 60);
  return (
    rateCard.baseFarePaise +
    rateCard.airportPickupChargePaise +
    Math.max(0, Math.round(tollPaise)) +
    distanceChargePaise +
    timeChargePaise
  );
}

/**
 * Computes fair route-segment-based fare allocation in integer paise:
 * - Shared route segments are split proportionally by seatCount among passengers still aboard.
 * - Exclusive solo segments (final drop-off legs) are allocated 100% to the remaining passenger.
 * - Base, pickup charge, and toll are split proportionally by seatCount.
 * - Guarantees sum(member.totalFarePaise) === quotedGroupFarePaise to the exact paisa.
 * - Guarantees platformCommissionPaise + driverPayoutPaise === quotedGroupFarePaise.
 */
export function calculateSegmentBasedGroupFare(input: GroupFareInput): GroupFareResult {
  const stops = input.orderedStops;
  if (stops.length < 2) {
    return { valid: false, reason: "Shared fare calculation requires at least 2 passengers." };
  }

  const rateCard = input.rateCards[input.vehicleCategory];
  const tollPaise =
    input.tollPaiseOverride !== undefined
      ? Math.round(input.tollPaiseOverride)
      : rateCard.tollEstimatePaise;

  const baseFarePaise = rateCard.baseFarePaise;
  const pickupChargePaise = rateCard.airportPickupChargePaise;

  // Per-leg integer paise costs
  let distanceChargePaise = 0;
  let timeChargePaise = 0;
  let totalDistanceMeters = 0;
  let totalDurationSeconds = 0;

  const legCostsPaise = stops.map((stop) => {
    const legDist = Math.max(0, Math.round(stop.legDistanceMeters));
    const legDur = Math.max(0, Math.round(stop.legDurationSeconds));
    const distPaise = Math.round((legDist * rateCard.perKmPaise) / 1000);
    const timePaise = Math.round((legDur * rateCard.perMinPaise) / 60);
    distanceChargePaise += distPaise;
    timeChargePaise += timePaise;
    totalDistanceMeters += legDist;
    totalDurationSeconds += legDur;
    return {
      legDist,
      legDur,
      totalPaise: distPaise + timePaise,
    };
  });

  const quotedGroupFarePaise =
    baseFarePaise + pickupChargePaise + tollPaise + distanceChargePaise + timeChargePaise;

  const seatWeights = stops.map((s) => s.seatCount);
  const baseAndPickupShares = allocateIntegerPaise(baseFarePaise + pickupChargePaise, seatWeights);
  const tollShares = allocateIntegerPaise(tollPaise, seatWeights);

  const sharedSegmentsTotals = stops.map(() => 0);
  const exclusiveDetourTotals = stops.map(() => 0);
  const segmentsByMember: FareSegmentAllocationDto[][] = stops.map(() => []);

  // Allocate each route leg among passengers still inside the cab during that leg (indices >= legIdx)
  for (let legIdx = 0; legIdx < stops.length; legIdx++) {
    const legInfo = legCostsPaise[legIdx]!;
    const activeIndices: number[] = [];
    for (let m = legIdx; m < stops.length; m++) {
      activeIndices.push(m);
    }

    const activeWeights = activeIndices.map((idx) => stops[idx]!.seatCount);
    const allocatedShares = allocateIntegerPaise(legInfo.totalPaise, activeWeights);
    const isExclusiveDetour = activeIndices.length === 1;
    const fromLabel = legIdx === 0 ? "BOM Airport" : stops[legIdx - 1]!.generalArea;
    const toLabel = stops[legIdx]!.generalArea;

    activeIndices.forEach((memberIdx, pos) => {
      const share = allocatedShares[pos]!;
      if (isExclusiveDetour) {
        exclusiveDetourTotals[memberIdx] = exclusiveDetourTotals[memberIdx]! + share;
      } else {
        sharedSegmentsTotals[memberIdx] = sharedSegmentsTotals[memberIdx]! + share;
      }
      segmentsByMember[memberIdx]!.push({
        segmentIndex: legIdx + 1,
        label: `${fromLabel} → ${toLabel}`,
        distanceMeters: legInfo.legDist,
        durationSeconds: legInfo.legDur,
        ridersSharingCount: activeIndices.length,
        segmentTotalPaise: legInfo.totalPaise,
        allocatedPaise: share,
        isExclusiveDetour,
      });
    });
  }

  const memberBreakdowns = new Map<string, PassengerFareBreakdownDto>();
  let totalAllocatedPaise = 0;

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i]!;
    const baseAndPickupSharePaise = baseAndPickupShares[i]!;
    const tollSharePaise = tollShares[i]!;
    const sharedSegmentsPaise = sharedSegmentsTotals[i]!;
    const exclusiveDetourPaise = exclusiveDetourTotals[i]!;
    const totalFarePaise =
      baseAndPickupSharePaise + tollSharePaise + sharedSegmentsPaise + exclusiveDetourPaise;
    totalAllocatedPaise += totalFarePaise;

    const soloVehicle =
      selectSmallestVehicle(
        stop.seatCount,
        computeLuggageUnits(stop.luggageCount, stop.luggageSize),
      ) ?? "SEDAN";
    const soloCard = input.rateCards[soloVehicle];
    const soloFarePaise = calculateSoloFarePaise(
      soloCard,
      stop.directDistanceMeters,
      stop.directDurationSeconds,
      tollPaise,
    );

    const savingsPaise = soloFarePaise - totalFarePaise;
    const savingsPercent =
      soloFarePaise > 0 ? Math.round((savingsPaise / soloFarePaise) * 10000) / 100 : 0;

    if (input.enforceMinSavings !== false) {
      const minRequiredSavingsPaise = Math.ceil((soloFarePaise * input.minSavingsBps) / 10000);
      if (savingsPaise <= 0 || savingsPaise < minRequiredSavingsPaise) {
        return {
          valid: false,
          reason: `Shared fare does not provide at least ${(input.minSavingsBps / 100).toFixed(1)}% savings for every passenger.`,
        };
      }
    }

    memberBreakdowns.set(stop.tripRequestId, {
      baseAndPickupSharePaise,
      sharedSegmentsPaise,
      exclusiveDetourPaise,
      tollSharePaise,
      totalFarePaise,
      soloFarePaise,
      savingsPaise: Math.max(0, savingsPaise),
      savingsPercent: Math.max(0, savingsPercent),
      segments: segmentsByMember[i]!,
    });
  }

  // Exact integer-paise invariants
  if (totalAllocatedPaise !== quotedGroupFarePaise) {
    throw new Error(
      `Fare allocation invariant violated: allocated ${totalAllocatedPaise} != quoted ${quotedGroupFarePaise}`,
    );
  }

  const platformCommissionPaise = Math.round(
    (quotedGroupFarePaise * input.platformCommissionBps) / 10000,
  );
  const driverPayoutPaise = quotedGroupFarePaise - platformCommissionPaise;

  return {
    valid: true,
    vehicleCategory: input.vehicleCategory,
    quotedGroupFarePaise,
    baseFarePaise,
    pickupChargePaise,
    tollPaise,
    distanceChargePaise,
    timeChargePaise,
    platformCommissionBps: input.platformCommissionBps,
    platformCommissionPaise,
    driverPayoutPaise,
    totalDistanceMeters,
    totalDurationSeconds,
    memberBreakdowns,
  };
}

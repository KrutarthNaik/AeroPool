"use client";

import {
  MUMBAI_AIRPORT,
  type DepartureMode,
  type MatchCandidateDto,
  type MatchCandidatesResponseDto,
  type MatchGroupDto,
  type RideBookingDto,
  type VerificationStatus,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { CarFront, Clock, ShieldCheck, Users } from "lucide-react";
import { useEffect, useState } from "react";
import {
  RouteTimeline,
  StateBanner,
  VehicleIllustration,
} from "@/components/ui/aero-primitives";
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

export interface PassengerMatchesPanelProps {
  verificationStatus: VerificationStatus;
  selectedTripId: string | null;
  initialMatchGroups: MatchGroupDto[];
  onMatchesChanged: () => void;
  onBookingCreated?: (booking: RideBookingDto) => void;
}

/**
 * Privacy-safe matching panel displaying ONLY verified co-passenger counts,
 * general destination areas, estimated fares/savings, waiting & detour times,
 * planned drop-off order, recommended vehicle category, and score breakdown.
 */
export function PassengerMatchesPanel({
  verificationStatus,
  selectedTripId,
  initialMatchGroups,
  onMatchesChanged,
  onBookingCreated,
}: PassengerMatchesPanelProps) {
  const { getToken } = useSupabaseAuth();
  const [matchGroups, setMatchGroups] = useState<MatchGroupDto[]>(initialMatchGroups);
  const [candidatesResult, setCandidatesResult] =
    useState<MatchCandidatesResponseDto | null>(null);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMatchGroups(initialMatchGroups);
  }, [initialMatchGroups]);

  useEffect(() => {
    if (!selectedTripId) {
      setCandidatesResult(null);
      return;
    }

    const controller = new AbortController();
    setLoadingCandidates(true);
    setError(null);
    setNotice(null);

    void (async () => {
      try {
        const token = await getToken();
        const res = await apiFetch<MatchCandidatesResponseDto>(
          `/passenger/matches/candidates/${encodeURIComponent(selectedTripId)}`,
          { token, signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setCandidatesResult(res);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Failed to load compatible matches.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingCandidates(false);
        }
      }
    })();

    return () => controller.abort();
  }, [selectedTripId, getToken]);

  async function handleConfirm(candidate: MatchCandidateDto) {
    if (!selectedTripId) return;
    setBusyKey(candidate.candidateKey);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; matchGroup: MatchGroupDto }>(
        "/passenger/matches/confirm",
        {
          method: "POST",
          token,
          body: JSON.stringify({
            tripId: selectedTripId,
            candidateTripIds: candidate.candidateTripIds,
          }),
        },
      );
      setMatchGroups((prev) => [res.matchGroup, ...prev]);
      setCandidatesResult(null);
      setNotice(
        `Shared match confirmed (${res.matchGroup.vehicleLabel}) — estimated savings ₹${res.matchGroup.currentUserSummary.estimatedSavingsInr}.`,
      );
      onMatchesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm shared match.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBookShared(
    candidate: MatchCandidateDto,
    departureMode: DepartureMode,
  ) {
    if (!selectedTripId) return;
    setBusyKey(`${candidate.candidateKey}:${departureMode}`);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; booking: RideBookingDto }>(
        "/passenger/bookings",
        {
          method: "POST",
          token,
          body: JSON.stringify({
            tripId: selectedTripId,
            candidateTripIds: candidate.candidateTripIds,
            departureMode,
          }),
        },
      );
      setCandidatesResult(null);
      setNotice(
        `Seat reserved (${res.booking.vehicleLabel}, Quote v${res.booking.quoteVersion}). Accept your quote in Shared Ride Bookings below before expiry.`,
      );
      onBookingCreated?.(res.booking);
      onMatchesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reserve shared ride.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCancelGroup(matchGroupId: string) {
    setBusyKey(matchGroupId);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; matchGroup: MatchGroupDto }>(
        `/passenger/matches/${encodeURIComponent(matchGroupId)}/cancel`,
        { method: "POST", token },
      );
      setMatchGroups((prev) =>
        prev.map((g) => (g.id === res.matchGroup.id ? res.matchGroup : g)),
      );
      setNotice("Match cancelled. Eligible co-passengers have been returned to UNMATCHED.");
      onMatchesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel match.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Card className="overflow-hidden border-slate-200/90 shadow-aero">
      <CardHeader className="border-b border-slate-100 bg-slate-50/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-[#0B1426]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1426] text-[#38BDF8]">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
            Shared Cab Matching
          </CardTitle>
          <Badge
            variant={
              verificationStatus === "VERIFIED"
                ? "emerald"
                : verificationStatus === "REJECTED"
                  ? "danger"
                  : "warning"
            }
          >
            Identity: {verificationStatus}
          </Badge>
        </div>
        <CardDescription>
          Deterministic flight-aware matching using route overlap, pickup timing, capacity, and
          detour limits. Exact home addresses, phone numbers, and boarding-pass details are never
          shared with other passengers.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 pt-5">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}

        {verificationStatus !== "VERIFIED" && (
          <StateBanner
            kind="warning"
            title="Identity verification required for shared pools"
            message="Shared ride matching requires a VERIFIED identity status for safety. You can still register arrival trips above."
          />
        )}

        {selectedTripId && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-[#0F172A]">
                Compatible Shared Rides
              </h3>
              {candidatesResult && (
                <Badge variant="outline">
                  {candidatesResult.matches.length} option(s) found
                </Badge>
              )}
            </div>

            {loadingCandidates ? (
              <StateBanner
                kind="loading"
                message="Evaluating compatible routes, luggage capacity, and waiting limits..."
              />
            ) : candidatesResult && !candidatesResult.eligible ? (
              <StateBanner
                kind="warning"
                message={candidatesResult.ineligibleReason ?? "Trip is not currently eligible for matching."}
              />
            ) : candidatesResult && candidatesResult.matches.length === 0 ? (
              <StateBanner
                kind="empty"
                message={
                  candidatesResult.safetyAdvisory ??
                  "No compatible shared cab pools found right now within your waiting, detour, and capacity limits."
                }
              />
            ) : (
              candidatesResult?.matches.map((match) => (
                <div
                  key={match.candidateKey}
                  className="aero-card-hover space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="hidden rounded-xl border border-slate-100 bg-slate-50 p-1.5 sm:block">
                        <VehicleIllustration category={match.vehicleCategory} />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold text-[#0B1426]">
                            {match.compatiblePassengerCount} Compatible Co-Passenger(s)
                          </span>
                          <Badge variant="emerald" className="gap-1">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            All Verified
                          </Badge>
                          <Badge variant="sky" className="gap-1">
                            <CarFront className="h-3 w-3" aria-hidden="true" />
                            {match.vehicleLabel}
                          </Badge>
                          <Badge variant="outline" className="tabular-nums">
                            Score {match.score.totalScore}/100
                          </Badge>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Seats {match.totalSeatsUsed}/{match.maxSeats} • Luggage{" "}
                          {match.totalLuggageUnits}/{match.maxLuggageUnits} • BOM{" "}
                          {match.pickupTerminal}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-start gap-1 sm:items-end">
                      <Badge variant="emerald" className="text-xs font-bold tabular-nums">
                        Save ₹{match.currentUserSummary.estimatedSavingsInr} (
                        {match.currentUserSummary.savingsPercent}%)
                      </Badge>
                      <div className="flex items-baseline gap-1.5 tabular-nums">
                        <span className="font-display text-lg font-extrabold text-[#0B1426]">
                          ₹{match.currentUserSummary.sharedFareInr}
                        </span>
                        <span className="text-[11px] text-[#64748B] line-through">
                          ₹{match.currentUserSummary.soloFareInr} solo
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-2 rounded-xl border border-slate-100 bg-slate-50/80 p-3 sm:grid-cols-3">
                    <div>
                      <p className="text-[11px] text-slate-500">Planned Pickup</p>
                      <p className="flex items-center gap-1 font-semibold tabular-nums text-[#0B1426]">
                        <Clock className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                        {formatIst(match.plannedPickupAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Estimated Waiting</p>
                      <p className="font-semibold tabular-nums text-[#0B1426]">
                        ~{match.currentUserSummary.estimatedWaitingMinutes} min wait
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Additional Travel</p>
                      <p className="font-semibold tabular-nums text-[#0B1426]">
                        +{match.currentUserSummary.additionalTravelMinutes} min detour
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-100 bg-white p-3 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Verified Co-Passengers (Privacy Protected)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {match.passengers.map((p) => (
                        <div
                          key={`${match.candidateKey}-p-${p.dropOffOrder}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px]"
                        >
                          <strong className="text-[#0B1426]">
                            {p.isCurrentUser ? "You" : (p.maskedFirstName ?? "Verified Rider")}
                          </strong>
                          <Badge variant="emerald">Verified</Badge>
                          {typeof p.completedJourneyCount === "number" && (
                            <span className="text-slate-500">
                              {p.completedJourneyCount} rides
                            </span>
                          )}
                          {p.companionsVerified === false && (
                            <Badge variant="warning">Guest Pending</Badge>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-100 bg-white p-3">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Planned Drop-Off Sequence
                    </p>
                    <RouteTimeline
                      originLabel={`BOM Terminal ${match.pickupTerminal}`}
                      stops={match.stops.map((stop) => ({
                        key: `${match.candidateKey}-${stop.sequenceOrder}`,
                        label: `${stop.generalArea}${stop.isCurrentUser ? " (Your drop-off)" : " (Verified co-passenger)"}`,
                        meta: `Est. drop-off ${formatIst(stop.estimatedDropoffAt)}`,
                        highlight: stop.isCurrentUser,
                      }))}
                    />
                  </div>

                  <details className="rounded-lg border border-slate-200 bg-slate-50/70">
                    <summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold text-[#475569] hover:text-[#0F172A]">
                      View fare & matching details (Score {match.score.totalScore}/100)
                    </summary>
                    <div className="space-y-1 border-t border-slate-200 px-3 py-2.5 text-[11px] text-[#64748B]">
                      <p>
                        Weights — Route (45%): <strong className="tabular-nums text-[#0F172A]">{match.score.routeCompatibility}</strong> •
                        Timing (25%): <strong className="tabular-nums text-[#0F172A]">{match.score.pickupTiming}</strong> •
                        Detour (15%): <strong className="tabular-nums text-[#0F172A]">{match.score.additionalTravelTime}</strong> •
                        Luggage (10%): <strong className="tabular-nums text-[#0F172A]">{match.score.luggageCompatibility}</strong> •
                        Same-Flight (5%): <strong className="tabular-nums text-[#0F172A]">{match.score.sameFlightPreference}</strong>
                      </p>
                      <p>{match.estimationNote}</p>
                    </div>
                  </details>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="teal"
                      disabled={busyKey !== null}
                      onClick={() => void handleBookShared(match, "DEPART_IMMEDIATELY")}
                    >
                      {busyKey === `${match.candidateKey}:DEPART_IMMEDIATELY`
                        ? "Reserving..."
                        : "Book & Depart Now"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyKey !== null}
                      onClick={() => void handleBookShared(match, "WAIT_FOR_MORE")}
                    >
                      {busyKey === `${match.candidateKey}:WAIT_FOR_MORE`
                        ? "Reserving..."
                        : "Book & Wait for More"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyKey !== null}
                      onClick={() => void handleConfirm(match)}
                    >
                      {busyKey === match.candidateKey
                        ? "Allocating..."
                        : "Lock Match Only"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        <div className="space-y-3">
          <h3 className="font-display text-sm font-bold text-[#0B1426]">Your Match Groups</h3>
          {matchGroups.length === 0 ? (
            <StateBanner
              kind="empty"
              message='No active or past shared matches yet. Click "Find Matches" on an UNMATCHED trip above.'
            />
          ) : (
            matchGroups.map((group) => (
              <div
                key={group.id}
                className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        group.status === "CONFIRMED"
                          ? "teal"
                          : group.status === "EXPIRED"
                            ? "secondary"
                            : "warning"
                      }
                    >
                      {group.status}
                    </Badge>
                    <strong className="font-display text-sm text-[#0B1426]">
                      {group.vehicleLabel} • {group.compatiblePassengerCount} co-passenger(s)
                    </strong>
                    <Badge variant="sky">BOM {group.pickupTerminal}</Badge>
                    <Badge variant="outline" className="tabular-nums">
                      Score {group.matchScore}/100
                    </Badge>
                  </div>
                  <Badge variant="emerald" className="tabular-nums">
                    ₹{group.currentUserSummary.sharedFareInr} • Saved ₹
                    {group.currentUserSummary.estimatedSavingsInr}
                  </Badge>
                </div>

                <p className="text-slate-600 tabular-nums">
                  Pickup: <strong className="text-[#0B1426]">{formatIst(group.plannedPickupAt)}</strong> •{" "}
                  Areas: {group.generalAreas.join(" → ")} • Wait: ~
                  {group.currentUserSummary.estimatedWaitingMinutes}m • Extra travel: +
                  {group.currentUserSummary.additionalTravelMinutes}m
                </p>

                {group.status === "CONFIRMED" && group.currentUserMemberStatus === "ALLOCATED" && (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busyKey === group.id}
                    onClick={() => void handleCancelGroup(group.id)}
                  >
                    Leave / Cancel Match
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}

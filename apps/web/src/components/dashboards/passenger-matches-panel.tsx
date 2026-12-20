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
import { useAuth } from "@clerk/nextjs";
import { CarFront, Clock, ShieldCheck, Users } from "lucide-react";
import { useEffect, useState } from "react";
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
  const { getToken } = useAuth();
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
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            Shared Cab Matching
          </CardTitle>
          <Badge variant={verificationStatus === "VERIFIED" ? "default" : "secondary"}>
            Identity: {verificationStatus}
          </Badge>
        </div>
        <CardDescription>
          Deterministic flight-aware matching using route overlap, pickup timing, capacity, and
          detour limits. Exact home addresses, phone numbers, and boarding-pass details are never
          shared with other passengers.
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

        {verificationStatus !== "VERIFIED" && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            Shared ride matching requires a <strong>VERIFIED</strong> identity status for safety.
            You can still register arrival trips above.
          </div>
        )}

        {selectedTripId && (
          <div className="space-y-3 rounded-md border border-border bg-secondary/20 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Compatible Shared Pools</h3>
              {candidatesResult && (
                <Badge variant="outline">
                  Evaluated: {candidatesResult.candidatesEvaluated} • Maps:{" "}
                  {candidatesResult.providerMode.toUpperCase()}
                </Badge>
              )}
            </div>

            {loadingCandidates ? (
              <p className="text-xs text-muted-foreground">
                Evaluating compatible routes, capacity, and waiting limits...
              </p>
            ) : candidatesResult && !candidatesResult.eligible ? (
              <p className="text-xs text-amber-800">{candidatesResult.ineligibleReason}</p>
            ) : candidatesResult && candidatesResult.matches.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No compatible shared cab pools found right now within your waiting, detour, and
                capacity limits.
              </p>
            ) : (
              candidatesResult?.matches.map((match) => (
                <div
                  key={match.candidateKey}
                  className="space-y-2.5 rounded-lg border border-border bg-card p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {match.compatiblePassengerCount} Compatible Co-Passenger(s)
                      </span>
                      <Badge variant="default" className="gap-1">
                        <ShieldCheck className="h-3 w-3" />
                        All Verified
                      </Badge>
                      <Badge variant="outline" className="gap-1">
                        <CarFront className="h-3 w-3" />
                        {match.vehicleLabel}
                      </Badge>
                      <Badge variant="secondary">Score: {match.score.totalScore}/100</Badge>
                    </div>
                    <span className="font-semibold text-emerald-700">
                      Save ₹{match.currentUserSummary.estimatedSavingsInr} (
                      {match.currentUserSummary.savingsPercent}%)
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      Planned Pickup: {formatIst(match.plannedPickupAt)} (Wait ~
                      {match.currentUserSummary.estimatedWaitingMinutes}m)
                    </span>
                    <span>
                      Est. Fare:{" "}
                      <strong className="text-foreground">
                        ₹{match.currentUserSummary.sharedFareInr}
                      </strong>{" "}
                      <span className="line-through">
                        ₹{match.currentUserSummary.soloFareInr}
                      </span>
                    </span>
                    <span>
                      Extra Travel: +{match.currentUserSummary.additionalTravelMinutes} min
                    </span>
                    <span>
                      Seats: {match.totalSeatsUsed}/{match.maxSeats} • Luggage:{" "}
                      {match.totalLuggageUnits}/{match.maxLuggageUnits}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <p className="font-medium text-foreground">
                      Planned Drop-Off Sequence ({match.generalAreas.join(" → ")}):
                    </p>
                    <ol className="list-decimal pl-5 text-muted-foreground space-y-0.5">
                      {match.stops.map((stop) => (
                        <li key={stop.sequenceOrder}>
                          <strong className="text-foreground">{stop.generalArea}</strong>
                          {stop.isCurrentUser ? " (Your drop-off)" : " (Verified co-passenger)"} •
                          Est. {formatIst(stop.estimatedDropoffAt)}
                        </li>
                      ))}
                    </ol>
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    Score breakdown — Route (45%): {match.score.routeCompatibility}, Timing (25%):{" "}
                    {match.score.pickupTiming}, Detour (15%): {match.score.additionalTravelTime},
                    Luggage (10%): {match.score.luggageCompatibility}, Same-Flight (5%):{" "}
                    {match.score.sameFlightPreference}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{match.estimationNote}</p>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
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
          <h3 className="text-sm font-semibold">Your Match Groups</h3>
          {matchGroups.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No active or past shared matches yet. Click &ldquo;Find Matches&rdquo; on an
              UNMATCHED trip above.
            </p>
          ) : (
            matchGroups.map((group) => (
              <div
                key={group.id}
                className="space-y-2 rounded-lg border border-border p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        group.status === "CONFIRMED"
                          ? "default"
                          : group.status === "EXPIRED"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      {group.status}
                    </Badge>
                    <strong className="text-foreground">
                      {group.vehicleLabel} • {group.compatiblePassengerCount} co-passenger(s)
                    </strong>
                    <Badge variant="outline">BOM {group.pickupTerminal}</Badge>
                    <Badge variant="secondary">Score: {group.matchScore}/100</Badge>
                  </div>
                  <span className="font-semibold text-emerald-700">
                    ₹{group.currentUserSummary.sharedFareInr} (Saved ₹
                    {group.currentUserSummary.estimatedSavingsInr})
                  </span>
                </div>

                <p className="text-muted-foreground">
                  Pickup: {formatIst(group.plannedPickupAt)} • Areas:{" "}
                  {group.generalAreas.join(" → ")} • Wait: ~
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

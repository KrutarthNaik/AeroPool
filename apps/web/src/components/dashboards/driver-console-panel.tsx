"use client";

import {
  formatPaiseToInr,
  MUMBAI_AIRPORT,
  VEHICLE_CATEGORIES,
  VEHICLE_SPECS,
  type DriverDispatchConsoleDto,
  type VehicleCategory,
} from "@aeropool/shared";
import { useAuth } from "@clerk/nextjs";
import {
  CarFront,
  CheckCircle2,
  MapPin,
  Navigation,
  Power,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DriverLiveGpsControl } from "@/components/dashboards/driver-live-gps-control";
import { apiFetch } from "@/lib/api-client";

function formatIst(iso: string | null): string {
  if (!iso) return "N/A";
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

export function DriverConsolePanel({
  initialConsole,
  initialVehicleMakeModel,
}: {
  initialConsole: DriverDispatchConsoleDto;
  initialVehicleMakeModel: string;
}) {
  const { getToken } = useAuth();
  const [state, setState] = useState<DriverDispatchConsoleDto>(initialConsole);

  // Vehicle profile form
  const [partnerOperatorName, setPartnerOperatorName] = useState(
    initialConsole.partnerOperatorName ?? "",
  );
  const [vehicleCategory, setVehicleCategory] = useState<VehicleCategory>(
    initialConsole.vehicleCategory,
  );
  const [vehicleMakeModel, setVehicleMakeModel] = useState(initialVehicleMakeModel);
  const [seatCapacity, setSeatCapacity] = useState(String(initialConsole.seatCapacity));
  const [luggageCapacity, setLuggageCapacity] = useState(String(initialConsole.luggageCapacity));
  const [terminal, setTerminal] = useState<"T1" | "T2">(initialConsole.preferredTerminal);

  // OTP inputs keyed by bookingMemberId
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [cancelReason, setCancelReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refreshConsole() {
    const token = await getToken();
    const fresh = await apiFetch<DriverDispatchConsoleDto>("/driver/console", { token });
    setState(fresh);
  }

  async function handleSaveVehicle(e: FormEvent) {
    e.preventDefault();
    setBusy("vehicle");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const updated = await apiFetch<DriverDispatchConsoleDto>("/driver/vehicle", {
        method: "PATCH",
        token,
        body: JSON.stringify({
          partnerOperatorName: partnerOperatorName || undefined,
          vehicleCategory,
          vehicleMakeModel,
          seatCapacity: Number(seatCapacity),
          luggageCapacity: Number(luggageCapacity),
        }),
      });
      setState(updated);
      setNotice("Vehicle profile & capacity saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save vehicle profile.");
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleAvailability(next: "ONLINE" | "OFFLINE") {
    setBusy("availability");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const updated = await apiFetch<DriverDispatchConsoleDto>("/driver/availability", {
        method: "PATCH",
        token,
        body: JSON.stringify({ availabilityStatus: next, preferredTerminal: terminal }),
      });
      setState(updated);
      setNotice(
        next === "ONLINE"
          ? `You are now ONLINE near BOM ${terminal}.`
          : "You are now OFFLINE.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update availability.");
    } finally {
      setBusy(null);
    }
  }

  async function runAssignmentAction(
    key: string,
    path: string,
    body: unknown,
    successMsg: string,
  ) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(path, {
        method: "POST",
        token,
        body: body ? JSON.stringify(body) : undefined,
      });
      await refreshConsole();
      setNotice(successMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assignment action failed.");
    } finally {
      setBusy(null);
    }
  }

  const offer = state.currentOffer;
  const active = state.activeAssignment;

  return (
    <div className="space-y-6">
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

      {/* Earnings Summary */}
      <div className="grid gap-4 sm:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Wallet className="h-4 w-4 text-primary" />
              Total Earned
            </CardTitle>
          </CardHeader>
          <CardContent className="text-lg font-bold">
            {formatPaiseToInr(state.earnings.totalEarnedPaise)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Completed Trips</CardTitle>
          </CardHeader>
          <CardContent className="text-lg font-bold">{state.earnings.completedTrips}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Scheduled Payout</CardTitle>
          </CardHeader>
          <CardContent className="text-lg font-bold text-emerald-700">
            {formatPaiseToInr(state.earnings.scheduledPayoutPaise)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Settled Payout</CardTitle>
          </CardHeader>
          <CardContent className="text-lg font-bold">
            {formatPaiseToInr(state.earnings.settledPayoutPaise)}
          </CardContent>
        </Card>
      </div>

      {/* Availability & Compliance */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Power className="h-5 w-5 text-primary" />
              BOM Pickup Availability
            </CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant={state.availabilityStatus === "ONLINE" ? "default" : "secondary"}>
                {state.availabilityStatus}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void refreshConsole()}
              >
                <RefreshCw className="mr-1 h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>
          </div>
          <CardDescription>
            Registered partner taxi operators only. Expired or unapproved documents block dispatch.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {!state.compliant && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 space-y-1">
              <p className="font-semibold">Not eligible for dispatch:</p>
              <ul className="list-disc pl-4">
                {state.complianceReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">Designated BOM Terminal</label>
              <select
                className="h-10 rounded-md border border-border bg-background px-3 text-sm"
                value={terminal}
                onChange={(e) => setTerminal(e.target.value as "T1" | "T2")}
              >
                <option value="T1">T1 (Domestic)</option>
                <option value="T2">T2 (International)</option>
              </select>
            </div>
            <Button
              disabled={busy !== null || state.availabilityStatus === "ON_TRIP"}
              variant={state.availabilityStatus === "ONLINE" ? "outline" : "default"}
              onClick={() =>
                void handleToggleAvailability(
                  state.availabilityStatus === "ONLINE" ? "OFFLINE" : "ONLINE",
                )
              }
            >
              {state.availabilityStatus === "ONLINE" ? "Go Offline" : "Go Online at BOM"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Incoming Offer */}
      {offer && (
        <Card className="border-primary/50">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-primary">
                <CarFront className="h-5 w-5" />
                Incoming Shared Ride Offer
              </CardTitle>
              <Badge variant="default">
                Guaranteed Payout: {formatPaiseToInr(offer.guaranteedPayoutPaise)}
              </Badge>
            </div>
            <CardDescription>
              Expires at {formatIst(offer.offerExpiresAt)} • Pickup ETA ~
              {offer.estimatedPickupEtaMinutes} min
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
              <span>Terminal: BOM {offer.pickupTerminal}</span>
              <span>Vehicle: {offer.vehicleLabel}</span>
              <span>
                Passengers: {offer.passengerCount} ({offer.totalSeatsUsed} seats)
              </span>
              <span>Luggage Units: {offer.totalLuggageUnits}</span>
              <span>
                Route: {(offer.totalDistanceMeters / 1000).toFixed(1)} km (~
                {Math.round(offer.totalDurationSeconds / 60)} min)
              </span>
            </div>
            <p className="font-medium text-foreground">
              Consolidated Drop-Off Areas: {offer.consolidatedAreas.join(" → ")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy !== null}
                onClick={() =>
                  void runAssignmentAction(
                    "accept",
                    `/driver/assignments/${offer.id}/respond`,
                    { action: "ACCEPT" },
                    "Ride accepted! Proceed to pickup zone and verify boarding OTPs.",
                  )
                }
              >
                Accept Ride
              </Button>
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  void runAssignmentAction(
                    "decline",
                    `/driver/assignments/${offer.id}/respond`,
                    { action: "DECLINE", reason: "Driver declined offer" },
                    "Offer declined and queued for reassignment.",
                  )
                }
              >
                Decline
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active Assignment Execution */}
      {active && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <Navigation className="h-5 w-5 text-primary" />
                Active Shared Ride ({active.bookingStatus})
              </CardTitle>
              <Badge variant="default">
                Guaranteed: {formatPaiseToInr(active.guaranteedPayoutPaise)}
              </Badge>
            </div>
            <CardDescription>{active.pickupInstructions}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <DriverLiveGpsControl
              bookingId={active.rideBookingId}
              bookingStatus={active.bookingStatus}
            />
            <div className="flex flex-wrap gap-2">
              {active.bookingStatus === "DRIVER_ASSIGNED" && (
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAssignmentAction(
                      "pickup",
                      `/driver/assignments/${active.id}/pickup`,
                      null,
                      "Arrived at BOM pickup zone. Verify passenger boarding OTPs.",
                    )
                  }
                >
                  <MapPin className="mr-1 h-3.5 w-3.5" />
                  Arrived at Pickup Zone
                </Button>
              )}
              {active.bookingStatus === "PICKUP" && (
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAssignmentAction(
                      "start",
                      `/driver/assignments/${active.id}/start`,
                      null,
                      "Trip started! Follow optimized drop-off sequence.",
                    )
                  }
                >
                  Start Shared Ride
                </Button>
              )}
            </div>

            <div className="space-y-2">
              <p className="font-semibold text-foreground">
                Optimized Drop-Off Sequence & Passenger Boarding OTP
              </p>
              {active.stops.map((stop) => (
                <div
                  key={stop.bookingMemberId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium text-foreground">
                      Stop #{stop.dropOffOrder}: {stop.generalArea}
                    </p>
                    <p className="text-muted-foreground">
                      {stop.seatCount} seat(s) • {stop.luggageCount} bag(s) • Extra time ~
                      {stop.estimatedAdditionalMinutes}m
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {stop.boardedAt ? (
                      <Badge variant="default" className="gap-1">
                        <ShieldCheck className="h-3 w-3" />
                        Boarded
                      </Badge>
                    ) : (
                      (active.bookingStatus === "DRIVER_ASSIGNED" ||
                        active.bookingStatus === "PICKUP") && (
                        <>
                          <Input
                            className="h-8 w-24 text-xs"
                            placeholder="4-digit OTP"
                            maxLength={6}
                            value={otpInputs[stop.bookingMemberId] ?? ""}
                            onChange={(e) =>
                              setOtpInputs((prev) => ({
                                ...prev,
                                [stop.bookingMemberId]: e.target.value,
                              }))
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAssignmentAction(
                                `otp-${stop.bookingMemberId}`,
                                `/driver/assignments/${active.id}/verify-otp`,
                                {
                                  bookingMemberId: stop.bookingMemberId,
                                  otp: otpInputs[stop.bookingMemberId] ?? "",
                                },
                                `Passenger #${stop.dropOffOrder} boarding OTP verified.`,
                              )
                            }
                          >
                            Verify OTP
                          </Button>
                        </>
                      )
                    )}

                    {stop.droppedOffAt ? (
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        Dropped Off
                      </Badge>
                    ) : (
                      active.bookingStatus === "IN_PROGRESS" && (
                        <Button
                          size="sm"
                          disabled={busy !== null}
                          onClick={() =>
                            void runAssignmentAction(
                              `drop-${stop.bookingMemberId}`,
                              `/driver/assignments/${active.id}/dropoff`,
                              { bookingMemberId: stop.bookingMemberId },
                              `Stop #${stop.dropOffOrder} marked dropped off.`,
                            )
                          }
                        >
                          Mark Dropped Off
                        </Button>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>

            {(active.bookingStatus === "DRIVER_ASSIGNED" ||
              active.bookingStatus === "PICKUP") && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <Input
                  className="h-9 max-w-xs text-xs"
                  placeholder="Cancellation reason (min 3 chars)"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy !== null || cancelReason.trim().length < 3}
                  onClick={() =>
                    void runAssignmentAction(
                      "cancel",
                      `/driver/assignments/${active.id}/cancel`,
                      { reason: cancelReason.trim() },
                      "Assignment cancelled and returned for reassignment.",
                    )
                  }
                >
                  Cancel Assignment
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Partner Operator Vehicle Profile */}
      <Card>
        <CardHeader>
          <CardTitle>Partner Operator & Vehicle Capacity</CardTitle>
          <CardDescription>
            Keep your commercial vehicle category and capacity accurate for automated matching.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveVehicle} className="grid gap-3 sm:grid-cols-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium">Partner Taxi Operator (optional)</label>
              <Input
                value={partnerOperatorName}
                onChange={(e) => setPartnerOperatorName(e.target.value)}
                placeholder="e.g. Mumbai Airport Cab Co-op"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Vehicle Category</label>
              <select
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                value={vehicleCategory}
                onChange={(e) => setVehicleCategory(e.target.value as VehicleCategory)}
              >
                {VEHICLE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {VEHICLE_SPECS[cat].label} ({cat})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Vehicle Make / Model</label>
              <Input
                value={vehicleMakeModel}
                onChange={(e) => setVehicleMakeModel(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Passenger Seat Capacity (1–6)</label>
              <Input
                type="number"
                min={1}
                max={6}
                value={seatCapacity}
                onChange={(e) => setSeatCapacity(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Luggage Unit Capacity (1–9)</label>
              <Input
                type="number"
                min={1}
                max={9}
                value={luggageCapacity}
                onChange={(e) => setLuggageCapacity(e.target.value)}
                required
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={busy !== null}>
                {busy === "vehicle" ? "Saving..." : "Save Vehicle Profile"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Trip History */}
      <Card>
        <CardHeader>
          <CardTitle>Trip History & Payout Status</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {state.tripHistory.length === 0 ? (
            <p className="text-muted-foreground">No completed or past assignments yet.</p>
          ) : (
            state.tripHistory.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.status === "COMPLETED" ? "default" : "secondary"}>
                    {item.status}
                  </Badge>
                  <Badge variant="outline">Payout: {item.payoutStatus}</Badge>
                  <span className="font-medium text-foreground">
                    BOM {item.pickupTerminal} → {item.consolidatedAreas.join(" → ")}
                  </span>
                </div>
                <span className="font-semibold text-foreground">
                  {formatPaiseToInr(item.guaranteedPayoutPaise)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

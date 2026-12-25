"use client";

import {
  formatPaiseToInr,
  MUMBAI_AIRPORT,
  VEHICLE_CATEGORIES,
  VEHICLE_SPECS,
  type DriverDispatchConsoleDto,
  type VehicleCategory,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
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
import {
  MetricTile,
  RouteTimeline,
  StateBanner,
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
import { Input } from "@/components/ui/input";
import { AeroShieldSettingsPanel } from "@/components/dashboards/aeroshield-settings-panel";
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
  const { getToken } = useSupabaseAuth();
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
      {error && <StateBanner kind="error" message={error} />}
      {notice && <StateBanner kind="success" message={notice} />}

      <AeroShieldSettingsPanel />

      {/* Earnings Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          label="Total Earned"
          value={formatPaiseToInr(state.earnings.totalEarnedPaise)}
          icon={<Wallet className="h-4 w-4 text-[#00BFA6]" aria-hidden="true" />}
          tone="navy"
        />
        <MetricTile
          label="Completed Trips"
          value={state.earnings.completedTrips}
          sublabel="BOM airport rides"
        />
        <MetricTile
          label="Scheduled Payout"
          value={formatPaiseToInr(state.earnings.scheduledPayoutPaise)}
          sublabel="Pending settlement"
          tone="emerald"
        />
        <MetricTile
          label="Settled Payout"
          value={formatPaiseToInr(state.earnings.settledPayoutPaise)}
          sublabel="Cleared via Route"
          tone="sky"
        />
      </div>

      {/* Availability & Compliance */}
      <Card className="overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-[#0B1426]">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1426] text-[#38BDF8]">
                <Power className="h-4 w-4" aria-hidden="true" />
              </span>
              BOM Pickup Availability
            </CardTitle>
            <div className="flex items-center gap-2">
              <Badge
                variant={
                  state.availabilityStatus === "ONLINE"
                    ? "teal"
                    : state.availabilityStatus === "ON_TRIP"
                      ? "sky"
                      : "secondary"
                }
              >
                {state.availabilityStatus}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void refreshConsole()}
              >
                <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </Button>
            </div>
          </div>
          <CardDescription>
            Registered partner taxi operators only. Expired or unapproved documents block dispatch.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 pt-5 text-xs">
          {!state.compliant && (
            <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900">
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
              <label className="text-xs font-medium text-slate-700">Designated BOM Terminal</label>
              <select
                className="h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-[#0B1426] focus:border-[#00BFA6] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]/40"
                value={terminal}
                onChange={(e) => setTerminal(e.target.value as "T1" | "T2")}
              >
                <option value="T1">T1 (Domestic)</option>
                <option value="T2">T2 (International)</option>
              </select>
            </div>
            <Button
              size="xl"
              disabled={busy !== null || state.availabilityStatus === "ON_TRIP"}
              variant={state.availabilityStatus === "ONLINE" ? "outline" : "teal"}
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
        <Card className="overflow-hidden border-2 border-[#00BFA6] bg-[#E6F9F6]/40 shadow-aero-md">
          <CardHeader className="border-b border-[#00BFA6]/25 bg-[#0B1426] text-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-white">
                <CarFront className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
                Incoming Shared Ride Offer
              </CardTitle>
              <Badge variant="emerald" className="text-xs font-bold tabular-nums">
                Guaranteed Payout: {formatPaiseToInr(offer.guaranteedPayoutPaise)}
              </Badge>
            </div>
            <CardDescription className="text-slate-300 tabular-nums">
              Expires at {formatIst(offer.offerExpiresAt)} • Pickup ETA ~
              {offer.estimatedPickupEtaMinutes} min
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-5 text-xs">
            <div className="grid gap-2 rounded-xl border border-[#00BFA6]/25 bg-white p-3 sm:grid-cols-4">
              <div>
                <p className="text-[11px] text-slate-500">Terminal</p>
                <p className="font-semibold text-[#0B1426]">BOM {offer.pickupTerminal}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Vehicle Tier</p>
                <p className="font-semibold text-[#0B1426]">{offer.vehicleLabel}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Load</p>
                <p className="font-semibold tabular-nums text-[#0B1426]">
                  {offer.passengerCount} pax ({offer.totalSeatsUsed} seats) •{" "}
                  {offer.totalLuggageUnits} bags
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Consolidated Route</p>
                <p className="font-semibold tabular-nums text-[#0B1426]">
                  {(offer.totalDistanceMeters / 1000).toFixed(1)} km (~
                  {Math.round(offer.totalDurationSeconds / 60)} min)
                </p>
              </div>
            </div>
            <p className="font-medium text-[#0B1426]">
              Drop-Off Areas: {offer.consolidatedAreas.join(" → ")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="teal"
                size="xl"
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
                size="xl"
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
        <Card className="overflow-hidden border-slate-200/90 shadow-aero-md">
          <CardHeader className="border-b border-slate-100 bg-[#0B1426] text-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-white">
                <Navigation className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
                Active Shared Ride
                <Badge variant="sky">{active.bookingStatus}</Badge>
              </CardTitle>
              <Badge variant="emerald" className="tabular-nums">
                Guaranteed: {formatPaiseToInr(active.guaranteedPayoutPaise)}
              </Badge>
            </div>
            <CardDescription className="text-slate-300">{active.pickupInstructions}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-5 text-xs">
            <DriverLiveGpsControl
              bookingId={active.rideBookingId}
              bookingStatus={active.bookingStatus}
            />
            <div className="flex flex-wrap gap-2">
              {active.bookingStatus === "DRIVER_ASSIGNED" && (
                <Button
                  size="xl"
                  variant="teal"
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
                  <MapPin className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Arrived at Pickup Zone
                </Button>
              )}
              {active.bookingStatus === "PICKUP" && (
                <Button
                  size="xl"
                  variant="teal"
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

            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="font-display font-bold text-[#0B1426]">
                Optimized Drop-Off Sequence & Passenger Boarding OTP
              </p>
              <RouteTimeline
                originLabel={`BOM Terminal ${active.pickupTerminal ?? terminal}`}
                stops={active.stops.map((stop) => ({
                  key: stop.bookingMemberId,
                  label: `Stop #${stop.dropOffOrder}: ${stop.generalArea}`,
                  meta: `${stop.seatCount} seat(s) • ${stop.luggageCount} bag(s) • Extra time ~${stop.estimatedAdditionalMinutes}m`,
                  completed: Boolean(stop.droppedOffAt),
                  highlight: Boolean(stop.boardedAt && !stop.droppedOffAt),
                }))}
              />
              <div className="space-y-2 pt-2">
                {active.stops.map((stop) => (
                  <div
                    key={stop.bookingMemberId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-[#0B1426]">
                        Stop #{stop.dropOffOrder}: {stop.generalArea}
                      </p>
                      <p className="text-slate-500">
                        {stop.seatCount} seat(s) • {stop.luggageCount} bag(s) • Extra time ~
                        {stop.estimatedAdditionalMinutes}m
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {stop.boardedAt ? (
                        <Badge variant="teal" className="gap-1">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Boarded
                        </Badge>
                      ) : (
                        (active.bookingStatus === "DRIVER_ASSIGNED" ||
                          active.bookingStatus === "PICKUP") && (
                          <>
                            <Input
                              className="h-9 w-28 font-mono text-xs tracking-wider"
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
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Dropped Off
                        </Badge>
                      ) : (
                        active.bookingStatus === "IN_PROGRESS" && (
                          <Button
                            size="xl"
                            variant="teal"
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
            </div>

            {(active.bookingStatus === "DRIVER_ASSIGNED" ||
              active.bookingStatus === "PICKUP") && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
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
      <Card className="overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <CardTitle className="text-[#0B1426]">Partner Operator & Vehicle Capacity</CardTitle>
          <CardDescription>
            Keep your commercial vehicle category and capacity accurate for automated matching.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-5">
          <form onSubmit={handleSaveVehicle} className="grid gap-3 text-xs sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-700">
                Partner Taxi Operator (optional)
              </label>
              <Input
                value={partnerOperatorName}
                onChange={(e) => setPartnerOperatorName(e.target.value)}
                placeholder="e.g. Mumbai Airport Cab Co-op"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-700">Vehicle Category</label>
              <select
                className="h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-[#0B1426] focus:border-[#00BFA6] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]/40"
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
              <label className="font-medium text-slate-700">Vehicle Make / Model</label>
              <Input
                value={vehicleMakeModel}
                onChange={(e) => setVehicleMakeModel(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-700">Passenger Seat Capacity (1–6)</label>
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
              <label className="font-medium text-slate-700">Luggage Unit Capacity (1–9)</label>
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
              <Button type="submit" variant="teal" disabled={busy !== null}>
                {busy === "vehicle" ? "Saving..." : "Save Vehicle Profile"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Trip History */}
      <Card className="overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <CardTitle className="text-[#0B1426]">Trip History & Payout Status</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5 pt-5 text-xs">
          {state.tripHistory.length === 0 ? (
            <StateBanner
              kind="empty"
              message="No completed or past assignments yet. Go online at BOM to receive offers."
            />
          ) : (
            state.tripHistory.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.status === "COMPLETED" ? "emerald" : "secondary"}>
                    {item.status}
                  </Badge>
                  <Badge variant="sky">Payout: {item.payoutStatus}</Badge>
                  <span className="font-medium text-[#0B1426]">
                    BOM {item.pickupTerminal} → {item.consolidatedAreas.join(" → ")}
                  </span>
                </div>
                <span className="font-display text-sm font-bold tabular-nums text-[#0B1426]">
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

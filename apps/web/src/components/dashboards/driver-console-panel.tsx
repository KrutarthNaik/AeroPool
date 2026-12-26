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
  PhoneCall,
  Power,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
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

type DriverTab = "drive" | "earnings" | "vehicle" | "safety";

export function DriverConsolePanel({
  initialConsole,
  initialVehicleMakeModel,
  docsSlot,
}: {
  initialConsole: DriverDispatchConsoleDto;
  initialVehicleMakeModel: string;
  docsSlot?: ReactNode;
}) {
  const { getToken } = useSupabaseAuth();
  const [state, setState] = useState<DriverDispatchConsoleDto>(initialConsole);
  const [activeTab, setActiveTab] = useState<DriverTab>("drive");

  // Vehicle profile form
  const [partnerOperatorName, setPartnerOperatorName] = useState(
    initialConsole.partnerOperatorName ?? "",
  );
  const [vehicleCategory, setVehicleCategory] = useState<VehicleCategory>(
    initialConsole.vehicleCategory,
  );
  const [vehicleMakeModel, setVehicleMakeModel] = useState(initialVehicleMakeModel);
  const [vehicleColor, setVehicleColor] = useState(initialConsole.vehicleColor ?? "");
  const [seatCapacity, setSeatCapacity] = useState(String(initialConsole.seatCapacity));
  const [luggageCapacity, setLuggageCapacity] = useState(String(initialConsole.luggageCapacity));
  const [terminal, setTerminal] = useState<"T1" | "T2">(initialConsole.preferredTerminal);

  // OTP inputs keyed by bookingMemberId
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [cancelReason, setCancelReason] = useState("");
  const [disputeTarget, setDisputeTarget] = useState<{ assignmentId: string; bookingMemberId: string } | null>(null);
  const [disputeReason, setDisputeReason] = useState("");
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
          vehicleColor: vehicleColor.trim() || undefined,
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

  const driverTabs: Array<{
    id: DriverTab;
    label: string;
    icon: typeof Navigation;
    alert?: boolean;
  }> = [
    { id: "drive", label: "Drive", icon: Navigation, alert: Boolean(offer || active) },
    {
      id: "earnings",
      label: "Earnings & Ledger",
      icon: Wallet,
      alert: state.earnings.unpaidPassengerCount > 0,
    },
    { id: "vehicle", label: "Vehicle & Docs", icon: CarFront, alert: !state.compliant },
    { id: "safety", label: "Safety", icon: ShieldCheck },
  ];

  return (
    <div className="space-y-4">
      {/* Mobile-first Driver 4-Tab Bar */}
      <nav
        role="tablist"
        aria-label="Driver console sections"
        className="sticky top-14 z-20 flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-aero"
      >
        {driverTabs.map(({ id, label, icon: Icon, alert }) => {
          const selected = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(id)}
              className={`inline-flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                selected
                  ? "bg-[#0B1426] text-white"
                  : "text-[#475569] hover:bg-slate-100 hover:text-[#0F172A]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
              {alert && (
                <span
                  className={`h-2 w-2 rounded-full ${
                    selected ? "bg-teal-300" : "bg-[#0D9488]"
                  }`}
                  aria-label="Attention needed"
                />
              )}
            </button>
          );
        })}
        <a
          href="tel:112"
          className="ml-auto inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-red-100"
        >
          <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
          112
        </a>
      </nav>

      {error && <StateBanner kind="error" message={error} />}
      {notice && <StateBanner kind="success" message={notice} />}

      {activeTab === "safety" && <AeroShieldSettingsPanel />}

      {activeTab === "earnings" && (
        <div className="space-y-4">
      {/* Earnings & Commission Ledger Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          label="Daily Earned (IST)"
          value={formatPaiseToInr(state.earnings.dailyEarnedPaise)}
          sublabel={`Month: ${formatPaiseToInr(state.earnings.monthlyEarnedPaise)}`}
          icon={<Wallet className="h-4 w-4 text-teal-300" aria-hidden="true" />}
          tone="navy"
        />
        <MetricTile
          label="Net Driver Earnings"
          value={formatPaiseToInr(state.earnings.totalDriverNetEarningsPaise)}
          sublabel={`Gross: ${formatPaiseToInr(state.earnings.totalGrossFarePaise)} • Comm: ${formatPaiseToInr(state.earnings.totalPlatformCommissionPaise)}`}
          tone="teal"
        />
        <MetricTile
          label="Cash Collected Directly"
          value={formatPaiseToInr(state.earnings.totalCashCollectedPaise)}
          sublabel={`UPI collected by platform: ${formatPaiseToInr(state.earnings.totalUpiCollectedPaise)}`}
          tone="emerald"
        />
        <MetricTile
          label="Commission Payable"
          value={formatPaiseToInr(state.earnings.outstandingCommissionPayablePaise)}
          sublabel={`Receivable payout: ${formatPaiseToInr(state.earnings.outstandingDriverPayoutReceivablePaise)}`}
          tone="sky"
        />
      </div>
      {state.earnings.unpaidPassengerCount > 0 && (
        <StateBanner
          kind="warning"
          title={`${state.earnings.unpaidPassengerCount} dropped-off passenger(s) with pending payment`}
          message={`Outstanding passenger balance: ${formatPaiseToInr(state.earnings.unpaidPassengerBalancePaise)}. Confirm cash receipt below only after collecting the exact locked fare.`}
        />
      )}
        </div>
      )}

      {activeTab === "drive" && (
        <div className="space-y-4">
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
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 tabular-nums">
                        <Badge variant="outline">
                          Locked Fare: {formatPaiseToInr(stop.lockedFarePaise)} ({stop.preferredPaymentMethod})
                        </Badge>
                        <Badge
                          variant={
                            stop.paymentStatus === "PAID_UPI" || stop.paymentStatus === "PAID_CASH"
                              ? "emerald"
                              : stop.paymentStatus === "DISPUTED" || stop.paymentStatus === "FAILED"
                                ? "danger"
                                : stop.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
                                    stop.paymentStatus === "AWAITING_PAYMENT"
                                  ? "warning"
                                  : "outline"
                          }
                        >
                          {stop.paymentStatus.replaceAll("_", " ")}
                        </Badge>
                        {stop.cashReceiptNumber && (
                          <span className="font-mono text-[10px] text-slate-500">
                            Receipt: {stop.cashReceiptNumber}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {stop.boardedAt ? (
                        <Badge variant="teal" className="gap-1">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Boarded
                        </Badge>
                      ) : stop.noShowAt ? (
                        <Badge variant="secondary">No-Show</Badge>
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
                            {active.bookingStatus === "PICKUP" && (
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={busy !== null}
                                onClick={() =>
                                  void runAssignmentAction(
                                    `noshow-${stop.bookingMemberId}`,
                                    `/driver/assignments/${active.id}/no-show`,
                                    {
                                      bookingMemberId: stop.bookingMemberId,
                                      reason: "Passenger did not arrive at pickup zone.",
                                    },
                                    `Stop #${stop.dropOffOrder} marked no-show.`,
                                  )
                                }
                              >
                                Mark No-Show
                              </Button>
                            )}
                          </>
                        )
                      )}

                      {stop.droppedOffAt ? (
                        <>
                          <Badge variant="secondary" className="gap-1">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Dropped Off
                          </Badge>
                          {(stop.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
                            stop.paymentStatus === "AWAITING_PAYMENT" ||
                            stop.paymentStatus === "FAILED") && (
                            <Button
                              size="sm"
                              variant="teal"
                              disabled={busy !== null}
                              onClick={() =>
                                void runAssignmentAction(
                                  `cash-${stop.bookingMemberId}`,
                                  `/driver/assignments/${active.id}/confirm-cash`,
                                  { bookingMemberId: stop.bookingMemberId },
                                  `Confirmed cash receipt of ${formatPaiseToInr(stop.lockedFarePaise)} for Stop #${stop.dropOffOrder}. Digital receipt issued.`,
                                )
                              }
                            >
                              Confirm Cash Received ({formatPaiseToInr(stop.lockedFarePaise)})
                            </Button>
                          )}
                          {stop.paymentStatus !== "DISPUTED" && stop.paymentStatus !== "WAIVED" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => {
                                setDisputeTarget({
                                  assignmentId: active.id,
                                  bookingMemberId: stop.bookingMemberId,
                                });
                                setDisputeReason("");
                              }}
                            >
                              Dispute
                            </Button>
                          )}
                        </>
                      ) : (
                        active.bookingStatus === "IN_PROGRESS" &&
                        !stop.noShowAt && (
                          <Button
                            size="xl"
                            variant="teal"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAssignmentAction(
                                `drop-${stop.bookingMemberId}`,
                                `/driver/assignments/${active.id}/dropoff`,
                                { bookingMemberId: stop.bookingMemberId },
                                `Stop #${stop.dropOffOrder} dropped off. Post-ride payment is now open for this passenger.`,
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
        </div>
      )}

      {activeTab === "vehicle" && (
        <div className="space-y-4">
          {docsSlot}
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
              <label className="font-medium text-slate-700">Vehicle Colour</label>
              <Input
                value={vehicleColor}
                onChange={(e) => setVehicleColor(e.target.value)}
                placeholder="e.g. Pearl White"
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
        </div>
      )}

      {disputeTarget && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="space-y-2 pt-4 text-xs text-amber-950">
            <p className="font-semibold">Report a payment dispute</p>
            <Input
              placeholder="Explain the issue (e.g. passenger left without paying, cash claim mismatch)..."
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="destructive"
                disabled={busy !== null || disputeReason.trim().length < 5}
                onClick={() => {
                  const target = disputeTarget;
                  setDisputeTarget(null);
                  void runAssignmentAction(
                    "dispute",
                    `/driver/assignments/${target.assignmentId}/dispute-payment`,
                    {
                      bookingMemberId: target.bookingMemberId,
                      reason: disputeReason.trim(),
                    },
                    "Payment dispute submitted to AeroPool admin operations.",
                  );
                }}
              >
                Submit Dispute
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDisputeTarget(null)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {activeTab === "earnings" && (
        <div className="space-y-4">
      {/* Settlement & Commission Ledger */}
      <Card className="overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <CardTitle className="text-[#0B1426]">Settlement & Commission Ledger</CardTitle>
          <CardDescription>
            Tracks UPI collected by AeroPool, cash collected directly by you, platform commission owed, and net payout obligations.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5 pt-5 text-xs">
          {state.earnings.settlements.length === 0 ? (
            <StateBanner kind="empty" message="No settlement ledger entries yet." />
          ) : (
            state.earnings.settlements.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3.5 tabular-nums"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        s.status === "SETTLED"
                          ? "emerald"
                          : s.status === "FAILED"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {s.status}
                    </Badge>
                    <span className="font-semibold text-[#0B1426]">
                      UPI: {formatPaiseToInr(s.upiCollectedByPlatformPaise)} • Cash:{" "}
                      {formatPaiseToInr(s.cashCollectedByDriverPaise)}
                    </span>
                    <span className="text-slate-500">
                      Comm owed: {formatPaiseToInr(s.commissionOwedByDriverPaise)}
                    </span>
                  </div>
                  {(s.deferralReason || s.failureReason) && (
                    <p className="text-[11px] text-amber-800">{s.deferralReason ?? s.failureReason}</p>
                  )}
                </div>
                <span className="font-display text-sm font-bold text-[#0B1426]">
                  {s.netDriverPayablePaise < 0
                    ? `Owe AeroPool ${formatPaiseToInr(Math.abs(s.netDriverPayablePaise))}`
                    : `Net Payout ${formatPaiseToInr(s.netDriverPayablePaise)}`}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Trip History */}
      <Card className="overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <CardTitle className="text-[#0B1426]">Trip History & Passenger Collection</CardTitle>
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
                className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                {item.stops.length > 0 && item.status === "COMPLETED" && (
                  <div className="space-y-1.5 border-t border-slate-100 pt-2">
                    {item.stops.map((stop) => (
                      <div
                        key={stop.bookingMemberId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 tabular-nums"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[#0B1426]">
                            Stop #{stop.dropOffOrder} ({stop.generalArea})
                          </span>
                          <span>{formatPaiseToInr(stop.lockedFarePaise)}</span>
                          <Badge
                            variant={
                              stop.paymentStatus === "PAID_UPI" || stop.paymentStatus === "PAID_CASH"
                                ? "emerald"
                                : stop.paymentStatus === "DISPUTED"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {stop.paymentStatus.replaceAll("_", " ")}
                          </Badge>
                          <span className="text-[10px] text-slate-500">
                            Comm: {formatPaiseToInr(stop.platformCommissionPaise)}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(stop.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
                            stop.paymentStatus === "AWAITING_PAYMENT" ||
                            stop.paymentStatus === "FAILED") && (
                            <Button
                              size="sm"
                              variant="teal"
                              disabled={busy !== null}
                              onClick={() =>
                                void runAssignmentAction(
                                  `hist-cash-${stop.bookingMemberId}`,
                                  `/driver/assignments/${item.id}/confirm-cash`,
                                  { bookingMemberId: stop.bookingMemberId },
                                  `Confirmed cash receipt of ${formatPaiseToInr(stop.lockedFarePaise)}.`,
                                )
                              }
                            >
                              Confirm Cash
                            </Button>
                          )}
                          {stop.paymentStatus !== "DISPUTED" && stop.paymentStatus !== "WAIVED" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => {
                                setDisputeTarget({
                                  assignmentId: item.id,
                                  bookingMemberId: stop.bookingMemberId,
                                });
                                setDisputeReason("");
                              }}
                            >
                              Dispute
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
        </div>
      )}
    </div>
  );
}

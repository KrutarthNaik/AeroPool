"use client";

import {
  formatPaiseToInr,
  LUGGAGE_SIZES,
  MUMBAI_AIRPORT,
  OPERATOR_RATE_CARDS_PAISE,
  requiresWomenOnlyPool,
  SAFETY_POOLING_PREFERENCE_LABELS,
  SAFETY_POOLING_PREFERENCES,
  type FlightLookupResultDto,
  type GeocodeResultDto,
  type LuggageSize,
  type MatchGroupDto,
  type MatchingPreference,
  type PassengerTripDto,
  type PlaceAutocompleteResponseDto,
  type PlaceSuggestionDto,
  type RideBookingDto,
  type RouteEstimateDto,
  type SafetyPoolingPreference,
  type VerificationStatus,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import {
  AlertTriangle,
  CalendarCheck,
  Clock,
  MapPin,
  PlaneLanding,
  Radio,
  RefreshCw,
  Route,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { PassengerBookingsPanel } from "@/components/dashboards/passenger-bookings-panel";
import { AeroShieldTripCompanions } from "@/components/dashboards/aeroshield-trip-companions";
import { PassengerMatchesPanel } from "@/components/dashboards/passenger-matches-panel";
import { TripRouteMap } from "@/components/maps/trip-route-map";
import { StateBanner } from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { apiFetch, isAbortError } from "@/lib/api-client";

type PassengerTab = "plan" | "matches" | "bookings" | "safety" | "profile";

const DRAFT_STORAGE_KEY = "aeropool_trip_draft_v3";

function estimateSoloFarePaise(distanceMeters: number, durationSeconds: number): number {
  const rate = OPERATOR_RATE_CARDS_PAISE.SEDAN;
  const km = Math.max(0, distanceMeters / 1000);
  const mins = Math.max(0, durationSeconds / 60);
  return Math.round(
    rate.baseFarePaise +
      rate.airportPickupChargePaise +
      km * rate.perKmPaise +
      mins * rate.perMinPaise,
  );
}

function formatLocal(iso: string | null): string {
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

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PassengerTripsManager({
  initialTrips,
  defaultTerminal,
  verificationStatus,
  initialMatchGroups,
  initialBookings,
  initialSearch,
  safetySlot,
  profileSlot,
}: {
  initialTrips: PassengerTripDto[];
  defaultTerminal: "T1" | "T2";
  verificationStatus: VerificationStatus;
  initialMatchGroups: MatchGroupDto[];
  initialBookings: RideBookingDto[];
  initialSearch?: {
    terminal?: "T1" | "T2";
    destination?: string;
    flight?: string;
    seats?: string;
  };
  safetySlot?: ReactNode;
  profileSlot?: ReactNode;
}) {
  const { getToken } = useSupabaseAuth();
  const [trips, setTrips] = useState<PassengerTripDto[]>(initialTrips);
  const [matchGroups, setMatchGroups] = useState<MatchGroupDto[]>(initialMatchGroups);
  const [bookings, setBookings] = useState<RideBookingDto[]>(initialBookings);
  const [matchingTripId, setMatchingTripId] = useState<string | null>(null);
  const [editingTripId, setEditingTripId] = useState<string | null>(null);
  const [pendingCancelTripId, setPendingCancelTripId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PassengerTab>(() => {
    if (initialSearch?.destination || initialSearch?.flight) return "plan";
    const hasLiveOrDue = initialBookings.some((b) => {
      if (b.status === "DRIVER_ASSIGNED" || b.status === "PICKUP" || b.status === "IN_PROGRESS") {
        return true;
      }
      const ps = b.currentUserSummary.paymentStatus;
      return Boolean(
        b.currentUserSummary.droppedOffAt &&
          (ps === "AWAITING_PAYMENT" ||
            ps === "UPI_PENDING" ||
            ps === "AWAITING_CASH_CONFIRMATION" ||
            ps === "FAILED"),
      );
    });
    return hasLiveOrDue ? "bookings" : "plan";
  });

  // Airport & Flight
  const [terminalCode, setTerminalCode] = useState<"T1" | "T2">(
    initialSearch?.terminal ?? defaultTerminal,
  );
  const terminalRef = useRef(terminalCode);
  terminalRef.current = terminalCode;
  const [flightNumber, setFlightNumber] = useState(initialSearch?.flight ?? "");
  const [arrivalDate, setArrivalDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [flightResult, setFlightResult] = useState<FlightLookupResultDto | null>(null);
  const [useManualTime, setUseManualTime] = useState(false);
  const [manualArrivalLocal, setManualArrivalLocal] = useState("");
  const [lookingUpFlight, setLookingUpFlight] = useState(false);

  // Destination & Route
  const [destQuery, setDestQuery] = useState(initialSearch?.destination ?? "");
  const [destinationBusy, setDestinationBusy] = useState(false);
  const [destinationMessage, setDestinationMessage] = useState<string | null>(null);
  const [manualPin, setManualPin] = useState(false);
  const [coordinateInput, setCoordinateInput] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestionDto[]>([]);
  const [placesMode, setPlacesMode] = useState<"mock" | "live" | null>(null);
  const [selectedDest, setSelectedDest] = useState<{
    placeId: string;
    address: string;
    latitude: number;
    longitude: number;
  } | null>(null);
  const [routeEstimate, setRouteEstimate] = useState<RouteEstimateDto | null>(null);

  // Preferences
  const [seatCount, setSeatCount] = useState(initialSearch?.seats ?? "1");
  const [luggageCount, setLuggageCount] = useState("1");
  const [luggageSize, setLuggageSize] = useState<LuggageSize>("MEDIUM");
  const [pickupReadinessMinutes, setPickupReadinessMinutes] = useState("30");
  const [maxWaitingMinutes, setMaxWaitingMinutes] = useState("45");
  const [maxAdditionalTravelMinutes, setMaxAdditionalTravelMinutes] = useState("30");
  const [matchingPreference, setMatchingPreference] = useState<MatchingPreference>(
    "SAME_OR_DIFFERENT_FLIGHT",
  );
  const [optInPooling, setOptInPooling] = useState(true);
  const [womenOnlyPreference, setWomenOnlyPreference] = useState(false);
  const [safetyPreference, setSafetyPreference] =
    useState<SafetyPoolingPreference>("STANDARD_VERIFIED");
  const [noSoloLegPreference, setNoSoloLegPreference] = useState(false);
  const [allowCrossTerminal, setAllowCrossTerminal] = useState(false);
  const [maxCoPassengers, setMaxCoPassengers] = useState("3");

  // Optional consent-based boarding-pass travel proof
  const [boardingPassConsent, setBoardingPassConsent] = useState(false);
  const [boardingPassRef, setBoardingPassRef] = useState("");

  const [busy, setBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const explicitSearchQueryRef = useRef<string | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const flightAbortRef = useRef<AbortController | null>(null);
  const lastRouteKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      geocodeAbortRef.current?.abort();
      autocompleteAbortRef.current?.abort();
      routeAbortRef.current?.abort();
      flightAbortRef.current?.abort();
    };
  }, []);

  // Restore non-sensitive trip form draft if no landing search override was passed.
  useEffect(() => {
    if (initialSearch?.destination || initialSearch?.flight || initialSearch?.terminal) return;
    try {
      const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as {
        terminalCode?: "T1" | "T2";
        flightNumber?: string;
        destQuery?: string;
        seatCount?: string;
        luggageCount?: string;
        luggageSize?: LuggageSize;
      };
      if (draft.terminalCode === "T1" || draft.terminalCode === "T2") {
        setTerminalCode(draft.terminalCode);
      }
      if (draft.flightNumber) setFlightNumber(draft.flightNumber);
      if (draft.destQuery) setDestQuery(draft.destQuery);
      if (draft.seatCount && /^[1-4]$/.test(draft.seatCount)) setSeatCount(draft.seatCount);
      if (draft.luggageCount && /^[0-6]$/.test(draft.luggageCount)) {
        setLuggageCount(draft.luggageCount);
      }
      if (draft.luggageSize && LUGGAGE_SIZES.includes(draft.luggageSize)) {
        setLuggageSize(draft.luggageSize);
      }
    } catch {
      // Ignore draft restore errors.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (editingTripId) return;
    try {
      window.sessionStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          terminalCode,
          flightNumber,
          destQuery,
          seatCount,
          luggageCount,
          luggageSize,
        }),
      );
    } catch {
      // Ignore storage quota errors.
    }
  }, [editingTripId, terminalCode, flightNumber, destQuery, seatCount, luggageCount, luggageSize]);

  const liveBookingsCount = useMemo(
    () =>
      bookings.filter(
        (b) =>
          b.status === "DRIVER_ASSIGNED" ||
          b.status === "PICKUP" ||
          b.status === "IN_PROGRESS",
      ).length,
    [bookings],
  );
  const unpaidPostRideCount = useMemo(
    () =>
      bookings.filter((b) => {
        const ps = b.currentUserSummary.paymentStatus;
        return Boolean(
          b.currentUserSummary.droppedOffAt &&
            (ps === "AWAITING_PAYMENT" ||
              ps === "UPI_PENDING" ||
              ps === "AWAITING_CASH_CONFIRMATION" ||
              ps === "FAILED"),
        );
      }).length,
    [bookings],
  );
  const soloEstimatePaise = useMemo(
    () =>
      routeEstimate
        ? estimateSoloFarePaise(routeEstimate.distanceMeters, routeEstimate.durationSeconds)
        : null,
    [routeEstimate],
  );

  useEffect(() => {
    const trimmed = destQuery.trim();
    if (explicitSearchQueryRef.current === trimmed || trimmed.length < 2 || (selectedDest && trimmed === selectedDest.address)) return;

    const controller = new AbortController();
    autocompleteAbortRef.current = controller;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const token = await getToken();
          const res = await apiFetch<PlaceAutocompleteResponseDto>(
            `/maps/autocomplete?query=${encodeURIComponent(trimmed)}`,
            { token, signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          setPlacesMode(res.providerMode);
          setSuggestions(res.suggestions);
          setDestinationMessage(res.suggestions.length ? "Select the correct full address below." : "No matching suggestions. Try a nearby locality, then move the map pin to your exact destination.");
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setDestinationMessage(err instanceof Error ? err.message : "Address search unavailable. Try a map pin.");
          }
        }
      })();
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [destQuery, selectedDest, getToken]);

  async function refreshRoute(
    term: "T1" | "T2",
    lat: number,
    lng: number,
    options?: { force?: boolean },
  ): Promise<boolean> {
    const routeKey = `${term}:${lat}:${lng}`;
    if (!options?.force && lastRouteKeyRef.current === routeKey && routeEstimate && !routeError) {
      return true;
    }

    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteBusy(true);
    setRouteEstimate(null);
    setRouteError(null);
    try {
      const token = await getToken();
      const route = await apiFetch<RouteEstimateDto>("/maps/route", {
        method: "POST",
        token,
        signal: controller.signal,
        timeoutMs: 12_000,
        retries: 1,
        body: JSON.stringify({
          airportCode: "BOM",
          terminalCode: term,
          destinationLatitude: lat,
          destinationLongitude: lng,
        }),
      });
      if (!controller.signal.aborted) {
        setRouteEstimate(route);
        setPlacesMode(route.providerMode);
        setRouteError(null);
        lastRouteKeyRef.current = routeKey;
        return true;
      }
      return false;
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return false;
      // Never re-throw into unhandled promise rejections or show stale/fabricated routes.
      setRouteEstimate(null);
      lastRouteKeyRef.current = null;
      setRouteError(
        err instanceof Error
          ? err.message
          : "Unable to calculate the route right now. Please try again.",
      );
      return false;
    } finally {
      if (routeAbortRef.current === controller) {
        setRouteBusy(false);
      }
    }
  }

  function beginDestinationSelection() {
    setError(null);
    setDestinationMessage(null);
    setSuggestions([]);
    autocompleteAbortRef.current?.abort();
    geocodeAbortRef.current?.abort();
    routeAbortRef.current?.abort();
    setRouteBusy(false);
    setRouteEstimate(null);
    setRouteError(null);
    lastRouteKeyRef.current = null;
    const controller = new AbortController();
    geocodeAbortRef.current = controller;
    setDestinationBusy(true);
    return controller;
  }

  async function handleSearch() {
    const query = destQuery.trim();
    if (query.length < 3) return;
    explicitSearchQueryRef.current = query;
    const controller = beginDestinationSelection();
    setManualPin(false);
    setSelectedDest(null);
    try {
      const token = await getToken();
      const result = await apiFetch<PlaceAutocompleteResponseDto>(
        `/maps/autocomplete?mode=search&query=${encodeURIComponent(query)}`,
        { token, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setPlacesMode(result.providerMode);
      setSuggestions(result.suggestions);
      setDestinationMessage(result.suggestions.length
        ? "Select the correct full address below to calculate your route."
        : "No matching place found. Try searching the nearby locality, then drop or drag the pin to your exact location.");
    } catch (err) {
      if (!controller.signal.aborted) {
        setDestinationMessage(err instanceof Error ? err.message : "Address search unavailable. Select a map pin instead.");
      }
    } finally {
      if (geocodeAbortRef.current === controller) setDestinationBusy(false);
    }
  }

  async function handleSelectSuggestion(s: PlaceSuggestionDto) {
    explicitSearchQueryRef.current = destQuery.trim();
    const controller = beginDestinationSelection();
    setManualPin(false);
    setSelectedDest(null);
    try {
      const token = await getToken();
      const param = `placeId=${encodeURIComponent(s.placeId)}`;
      const geo = await apiFetch<GeocodeResultDto>(`/maps/geocode?${param}`,
        { token, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (geo.placeId !== s.placeId) throw new Error("The selected place could not be confirmed. Search again or select a map pin.");
      setPlacesMode(geo.providerMode);
      setSelectedDest({
        placeId: geo.placeId, address: geo.formattedAddress,
        latitude: geo.latitude, longitude: geo.longitude,
      });
      setDestQuery(geo.formattedAddress);
      await refreshRoute(terminalRef.current, geo.latitude, geo.longitude);
    } catch (err) {
      if (!controller.signal.aborted) {
        setDestinationMessage(err instanceof Error ? err.message : "Address not found. Select a point on the map.");
      }
    } finally {
      if (geocodeAbortRef.current === controller) setDestinationBusy(false);
    }
  }

  async function handleMapClick(latitude: number, longitude: number) {
    const controller = beginDestinationSelection();
    const pinLabel = `Pinned destination (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`;
    setManualPin(true);
    setSelectedDest({ placeId: "", address: pinLabel, latitude, longitude });
    setDestQuery(pinLabel);
    try {
      const token = await getToken();
      const geo = await apiFetch<GeocodeResultDto>(
        `/maps/reverse-geocode?latitude=${encodeURIComponent(latitude)}&longitude=${encodeURIComponent(longitude)}`,
        { token, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setPlacesMode(geo.providerMode);
      const address = geo.formattedAddress || pinLabel;
      setSelectedDest({ placeId: "", address, latitude, longitude });
      setDestQuery(address);
    } catch {
      if (controller.signal.aborted) return;
      setDestinationMessage("Address lookup unavailable. Your exact pin is saved; optionally enter the address below.");
    } finally {
      if (geocodeAbortRef.current === controller) setDestinationBusy(false);
    }
    if (!controller.signal.aborted) await refreshRoute(terminalRef.current, latitude, longitude);
  }

  function selectEnteredCoordinates() {
    const parts = coordinateInput.trim().split(/[,\s]+/);
    const [lat, lng] = parts.map(Number);
    if (parts.length !== 2 || !parts[0] || !parts[1] || lat === undefined || lng === undefined ||
      !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      setDestinationMessage("Enter valid latitude and longitude, separated by a comma.");
      return;
    }
    void handleMapClick(lat, lng);
  }

  async function handleLookupFlight() {
    setError(null);
    setNotice(null);
    flightAbortRef.current?.abort();
    const controller = new AbortController();
    flightAbortRef.current = controller;
    setLookingUpFlight(true);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; flight: FlightLookupResultDto }>(
        `/flights/lookup?flightNumber=${encodeURIComponent(flightNumber)}&arrivalDate=${encodeURIComponent(arrivalDate)}`,
        { token, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setFlightResult(res.flight);
      if (res.flight.available) {
        setUseManualTime(false);
        if (res.flight.terminalCode) {
          terminalRef.current = res.flight.terminalCode;
          setTerminalCode(res.flight.terminalCode);
          if (selectedDest) {
            await refreshRoute(
              res.flight.terminalCode,
              selectedDest.latitude,
              selectedDest.longitude,
            );
          }
        }
      } else {
        setUseManualTime(true);
        setNotice(res.flight.message);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setUseManualTime(true);
      setError(
        err instanceof Error
          ? `${err.message} You can enter your arrival time manually.`
          : "Flight lookup failed. Enter arrival time manually.",
      );
    } finally {
      if (flightAbortRef.current === controller) {
        setLookingUpFlight(false);
      }
    }
  }

  function resetForm() {
    geocodeAbortRef.current?.abort();
    routeAbortRef.current?.abort();
    setDestinationBusy(false);
    setRouteBusy(false);
    setManualPin(false);
    setDestinationMessage(null);
    setEditingTripId(null);
    setFlightNumber("");
    setFlightResult(null);
    setUseManualTime(false);
    setManualArrivalLocal("");
    explicitSearchQueryRef.current = null;
    autocompleteAbortRef.current?.abort();
    setSuggestions([]);
    setDestQuery("");
    setSelectedDest(null);
    setRouteEstimate(null);
    setRouteError(null);
    lastRouteKeyRef.current = null;
    setSeatCount("1");
    setLuggageCount("1");
    setLuggageSize("MEDIUM");
    setPickupReadinessMinutes("30");
    setMaxWaitingMinutes("45");
    setMaxAdditionalTravelMinutes("30");
    setMatchingPreference("SAME_OR_DIFFERENT_FLIGHT");
    setOptInPooling(true);
    setAllowCrossTerminal(false);
    setMaxCoPassengers("3");
    setBoardingPassConsent(false);
    setBoardingPassRef("");
  }

  function startEdit(trip: PassengerTripDto) {
    geocodeAbortRef.current?.abort();
    routeAbortRef.current?.abort();
    setDestinationBusy(false);
    setManualPin(false);
    setDestinationMessage(null);
    setEditingTripId(trip.id);
    terminalRef.current = trip.terminalCode;
    setTerminalCode(trip.terminalCode);
    setFlightNumber(trip.flightNumber);
    setArrivalDate(trip.arrivalDate);
    setUseManualTime(trip.arrivalTimeSource === "MANUAL");
    setManualArrivalLocal(toDatetimeLocalValue(trip.estimatedArrivalAt));
    explicitSearchQueryRef.current = null;
    autocompleteAbortRef.current?.abort();
    setSuggestions([]);
    setDestQuery(trip.destinationAddress);
    setSelectedDest({
      placeId: trip.destinationPlaceId ?? "",
      address: trip.destinationAddress,
      latitude: trip.destinationLatitude,
      longitude: trip.destinationLongitude,
    });
    setRouteEstimate({
      success: true,
      providerMode: placesMode ?? "mock",
      cached: false,
      originTerminal: trip.terminalCode,
      distanceMeters: trip.routeDistanceMeters,
      durationSeconds: trip.routeDurationSeconds,
      summary: trip.routeSummary,
      polyline: trip.routePolyline,
      coordinates: undefined,
      attribution: "Powered by Geoapify | © OpenStreetMap contributors",
      estimationNote:
        "Stored route estimate; click the map or update destination to refresh driving duration.",
    });
    setSeatCount(String(trip.seatCount));
    setLuggageCount(String(trip.luggageCount));
    setLuggageSize(trip.luggageSize);
    setPickupReadinessMinutes(String(trip.pickupReadinessMinutes));
    setMaxWaitingMinutes(String(trip.maxWaitingMinutes));
    setMaxAdditionalTravelMinutes(String(trip.maxAdditionalTravelMinutes));
    setMatchingPreference(trip.matchingPreference);
    setOptInPooling(trip.optInPooling ?? true);
    setAllowCrossTerminal(trip.allowCrossTerminal ?? false);
    setMaxCoPassengers(String(trip.maxCoPassengers ?? 3));
    setBoardingPassConsent(false);
    setBoardingPassRef("");
    setNotice("Editing unmatched trip request.");
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!selectedDest) {
      setError("Search for an address or select your exact destination on the map.");
      return;
    }

    if (destinationBusy || routeBusy || routeError || !routeEstimate || routeEstimate.originTerminal !== terminalCode) {
      setError("Please wait for a valid driving route or retry the route calculation.");
      return;
    }

    const manualIso = manualArrivalLocal ? new Date(manualArrivalLocal).toISOString() : undefined;
    if (useManualTime && !manualIso) {
      setError("Please provide your manual arrival date and time.");
      return;
    }

    setBusy(true);
    try {
      const token = await getToken();
      if (editingTripId) {
        const res = await apiFetch<{ success: true; trip: PassengerTripDto }>(
          `/passenger/trips/${editingTripId}`,
          {
            method: "PATCH",
            token,
            body: JSON.stringify({
              terminalCode,
              arrivalTimeSource: useManualTime ? "MANUAL" : undefined,
              manualArrivalTime: useManualTime ? manualIso : undefined,
              destinationPlaceId: selectedDest.placeId,
              destinationAddress: selectedDest.address,
              destinationLatitude: selectedDest.latitude,
              destinationLongitude: selectedDest.longitude,
              seatCount: Number(seatCount),
              luggageCount: Number(luggageCount),
              luggageSize,
              pickupReadinessMinutes: Number(pickupReadinessMinutes),
              maxWaitingMinutes: Number(maxWaitingMinutes),
              maxAdditionalTravelMinutes: Number(maxAdditionalTravelMinutes),
              matchingPreference,
              optInPooling,
              womenOnlyPreference: requiresWomenOnlyPool(safetyPreference),
              safetyPreference,
              noSoloLegPreference,
              allowCrossTerminal,
              maxCoPassengers: Number(maxCoPassengers),
              boardingPassConsent: boardingPassConsent && boardingPassRef ? true : undefined,
              boardingPassRef: boardingPassConsent && boardingPassRef ? boardingPassRef : undefined,
            }),
          },
        );
        setTrips((prev) => prev.map((t) => (t.id === res.trip.id ? res.trip : t)));
        setNotice("Trip request updated.");
        resetForm();
      } else {
        const res = await apiFetch<{ success: true; trip: PassengerTripDto }>(
          "/passenger/trips",
          {
            method: "POST",
            token,
            body: JSON.stringify({
              airportCode: "BOM",
              terminalCode,
              flightNumber,
              arrivalDate,
              arrivalTimeSource: useManualTime ? "MANUAL" : "AVIATIONSTACK",
              manualArrivalTime: useManualTime ? manualIso : undefined,
              destinationPlaceId: selectedDest.placeId || undefined,
              destinationAddress: selectedDest.address,
              destinationLatitude: selectedDest.latitude,
              destinationLongitude: selectedDest.longitude,
              seatCount: Number(seatCount),
              luggageCount: Number(luggageCount),
              luggageSize,
              pickupReadinessMinutes: Number(pickupReadinessMinutes),
              maxWaitingMinutes: Number(maxWaitingMinutes),
              maxAdditionalTravelMinutes: Number(maxAdditionalTravelMinutes),
              matchingPreference,
              optInPooling,
              womenOnlyPreference: requiresWomenOnlyPool(safetyPreference),
              safetyPreference,
              noSoloLegPreference,
              allowCrossTerminal,
              maxCoPassengers: Number(maxCoPassengers),
              boardingPassConsent,
              boardingPassRef: boardingPassConsent ? boardingPassRef : "",
            }),
          },
        );
        setTrips((prev) => [res.trip, ...prev]);
        setNotice("Trip registered as UNMATCHED. Pickup window calculated.");
        resetForm();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save trip request.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshFlight(tripId: string) {
    setError(null);
    setRowBusyId(tripId);
    try {
      const token = await getToken();
      const res = await apiFetch<{
        success: true;
        updated: boolean;
        autoChangedConfirmedBooking?: boolean;
        recommendedPickupWindowStart?: string;
        recommendedPickupWindowEnd?: string;
        delayChanged?: boolean;
        message: string;
        trip: PassengerTripDto;
      }>(`/passenger/trips/${tripId}/refresh-flight`, { method: "POST", token });
      setTrips((prev) => prev.map((t) => (t.id === res.trip.id ? res.trip : t)));
      if (
        !res.updated &&
        res.recommendedPickupWindowStart &&
        res.recommendedPickupWindowEnd
      ) {
        setNotice(
          `${res.message} Recommended window: ${formatLocal(res.recommendedPickupWindowStart)} – ${formatLocal(res.recommendedPickupWindowEnd)}.`,
        );
      } else {
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh flight status.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function handleCancel(tripId: string) {
    setError(null);
    setRowBusyId(tripId);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; trip: PassengerTripDto }>(
        `/passenger/trips/${tripId}/cancel`,
        { method: "POST", token },
      );
      setTrips((prev) => prev.map((t) => (t.id === res.trip.id ? res.trip : t)));
      setNotice("Trip request cancelled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel trip.");
    } finally {
      setRowBusyId(null);
    }
  }

  const step1Done = flightNumber.trim().length >= 3;
  const step2Done = Boolean(selectedDest);

  const navTabs: Array<{
    id: PassengerTab;
    label: string;
    icon: typeof PlaneLanding;
    count?: number;
    alert?: boolean;
  }> = [
    { id: "plan", label: "Plan Journey", icon: PlaneLanding, count: trips.length || undefined },
    { id: "matches", label: "Ride Matches", icon: Users, count: matchGroups.length || undefined },
    {
      id: "bookings",
      label: "My Bookings",
      icon: CalendarCheck,
      count: bookings.length || undefined,
      alert: liveBookingsCount > 0 || unpaidPostRideCount > 0,
    },
    { id: "safety", label: "AeroShield Safety", icon: ShieldCheck },
    {
      id: "profile",
      label: "Profile",
      icon: UserCheck,
      alert: verificationStatus !== "VERIFIED",
    },
  ];

  return (
    <div className="space-y-5">
      {/* Context-aware actionable strip (only shown when something needs attention) */}
      {(liveBookingsCount > 0 || unpaidPostRideCount > 0 || verificationStatus !== "VERIFIED") && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-aero">
          <div className="flex flex-wrap items-center gap-2 text-[#0F172A]">
            {liveBookingsCount > 0 ? (
              <>
                <Radio className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
                <span>
                  <strong>{liveBookingsCount} live ride</strong> in progress — boarding OTP, live
                  map, and AeroShield controls ready.
                </span>
              </>
            ) : unpaidPostRideCount > 0 ? (
              <>
                <AlertTriangle className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
                <span>
                  <strong>{unpaidPostRideCount} completed ride</strong> waiting for post-ride UPI
                  or cash settlement.
                </span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
                <span>
                  Identity status is <strong>{verificationStatus}</strong>. Complete verification to
                  unlock shared ride matching.
                </span>
              </>
            )}
          </div>
          <Button
            size="sm"
            variant={liveBookingsCount > 0 || unpaidPostRideCount > 0 ? "teal" : "outline"}
            onClick={() =>
              setActiveTab(
                liveBookingsCount > 0 || unpaidPostRideCount > 0 ? "bookings" : "profile",
              )
            }
          >
            {liveBookingsCount > 0
              ? "Open Live Ride"
              : unpaidPostRideCount > 0
                ? "Complete Payment"
                : "Go to Profile"}
          </Button>
        </div>
      )}

      {/* Clean 5-tab passenger navigation */}
      <nav
        role="tablist"
        aria-label="Passenger portal navigation"
        className="sticky top-14 z-20 flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-aero"
      >
        {navTabs.map(({ id, label, icon: Icon, count, alert }) => {
          const selected = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(id)}
              className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                selected
                  ? "bg-[#0B1426] text-white"
                  : "text-[#475569] hover:bg-slate-100 hover:text-[#0F172A]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
              {typeof count === "number" && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    selected ? "bg-white/20 text-white" : "bg-slate-100 text-[#475569]"
                  }`}
                >
                  {count}
                </span>
              )}
              {alert && (
                <span
                  className={`h-2 w-2 rounded-full ${
                    selected ? "bg-teal-300" : "bg-[#0D9488]"
                  }`}
                  aria-label="Needs attention"
                />
              )}
            </button>
          );
        })}
      </nav>

      {activeTab === "plan" && (
        <div className="space-y-5">
      <Card id="plan-arrival" className="scroll-mt-32 overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-[#0F172A]">
              <PlaneLanding className="h-4.5 w-4.5 text-[#0D9488]" aria-hidden="true" />
              {editingTripId ? "Edit Unmatched Trip Request" : "Plan Your Airport Journey"}
            </CardTitle>
            <Badge variant="outline">BOM · {MUMBAI_AIRPORT.city}</Badge>
          </div>
          <CardDescription>
            Add your flight, pin your destination inside or outside Mumbai, and preview estimated
            fares before matching.
          </CardDescription>
          {/* 3-step visual progress bar */}
          <ol className="mt-3 grid gap-2 pt-1 sm:grid-cols-3" aria-label="Journey steps">
            {[
              { n: 1, title: "Flight & Arrival", done: step1Done },
              { n: 2, title: "Destination & Map", done: step2Done },
              { n: 3, title: "Seats, Luggage & Safety", done: false },
            ].map((s) => (
              <li
                key={s.n}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                  s.done
                    ? "border-teal-200 bg-[#F0FDFA] text-[#0F766E]"
                    : "border-slate-200 bg-slate-50/70 text-[#475569]"
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    s.done ? "bg-[#0D9488] text-white" : "bg-[#0B1426] text-white"
                  }`}
                >
                  {s.n}
                </span>
                <span className="font-semibold">{s.title}</span>
              </li>
            ))}
          </ol>
        </CardHeader>
        <CardContent className="pt-5">
          <form onSubmit={handleSubmit} className="space-y-6">
            {error && <StateBanner kind="error" message={error} />}
            {notice && <StateBanner kind="success" message={notice} />}

            {/* Step 1: Flight & Terminal */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0B1426] text-[10px] font-bold text-[#38BDF8]">
                  1
                </span>
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-[#0B1426]">
                  Flight & Terminal
                </h3>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Airport</label>
                  <Input value="BOM — Mumbai" disabled />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Terminal</label>
                  <select
                    className="h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-[#0B1426] focus:border-[#00BFA6] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]/40"
                    value={terminalCode}
                    onChange={(e) => {
                      const next = e.target.value as "T1" | "T2";
                      terminalRef.current = next;
                      setTerminalCode(next);
                      if (selectedDest) {
                        void refreshRoute(next, selectedDest.latitude, selectedDest.longitude);
                      }
                    }}
                  >
                    <option value="T1">T1 (Domestic)</option>
                    <option value="T2">T2 (International)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Flight Number</label>
                  <Input
                    value={flightNumber}
                    onChange={(e) => setFlightNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. 6E501 or AI101"
                    disabled={Boolean(editingTripId)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Arrival Date</label>
                  <Input
                    type="date"
                    value={arrivalDate}
                    onChange={(e) => setArrivalDate(e.target.value)}
                    disabled={Boolean(editingTripId)}
                    required
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {!editingTripId && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleLookupFlight}
                    disabled={!flightNumber || lookingUpFlight}
                  >
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {lookingUpFlight ? "Checking Flight..." : "Lookup Flight Status"}
                  </Button>
                )}
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={useManualTime}
                    onChange={(e) => setUseManualTime(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#00897B] focus:ring-[#38BDF8]"
                  />
                  Enter arrival time manually
                </label>
              </div>

              {flightResult && (
                <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="font-display text-[#0B1426]">
                      {flightResult.flightNumber} ({flightResult.flightStatus})
                    </strong>
                    <Badge
                      variant={
                        flightResult.available && flightResult.providerMode === "live"
                          ? "emerald"
                          : flightResult.providerMode === "mock"
                            ? "warning"
                            : "sky"
                      }
                    >
                      {flightResult.available && flightResult.providerMode === "live"
                        ? "LIVE · AVIATIONSTACK"
                        : flightResult.providerMode.toUpperCase()}
                    </Badge>
                    {flightResult.cached && <Badge variant="secondary">CACHED</Badge>}
                    {flightResult.fallbackReason && (
                      <Badge variant="warning">{flightResult.fallbackReason}</Badge>
                    )}
                    {typeof flightResult.quotaRemaining === "number" &&
                      typeof flightResult.quotaLimit === "number" && (
                        <Badge variant="outline" className="tabular-nums">
                          Quota: {flightResult.quotaRemaining}/{flightResult.quotaLimit} left
                        </Badge>
                      )}
                    {flightResult.delayMinutes > 0 && (
                      <Badge variant="warning">+{flightResult.delayMinutes}m delay</Badge>
                    )}
                  </div>
                  <p className="text-slate-600">
                    {flightResult.available
                      ? [
                          flightResult.airlineName,
                          flightResult.departureAirport || flightResult.originAirport
                            ? `${flightResult.departureAirport ?? flightResult.originAirport} → ${flightResult.arrivalAirport ?? "BOM"}`
                            : null,
                          flightResult.departureScheduledAt
                            ? `Dep: ${formatLocal(flightResult.departureScheduledAt)}`
                            : null,
                          `Est. Arrival: ${formatLocal(flightResult.estimatedArrivalAt)}`,
                          `Terminal: ${flightResult.terminalCode ?? terminalCode}`,
                        ]
                          .filter(Boolean)
                          .join(" • ")
                      : flightResult.message}
                  </p>
                  {flightResult.available && flightResult.message && (
                    <p
                      className={
                        flightResult.providerMode === "live"
                          ? "text-[11px] font-medium text-[#15803D]"
                          : "text-[11px] font-medium text-amber-700"
                      }
                    >
                      {flightResult.message}
                    </p>
                  )}
                  {flightResult.available &&
                    flightResult.estimatedArrivalAt &&
                    (() => {
                      const estMs = Date.parse(flightResult.estimatedArrivalAt);
                      if (Number.isNaN(estMs)) return null;
                      const readinessMin = Math.max(0, Number(pickupReadinessMinutes) || 30);
                      const waitMin = Math.max(0, Number(maxWaitingMinutes) || 45);
                      const recStart = new Date(estMs + readinessMin * 60_000).toISOString();
                      const recEnd = new Date(
                        estMs + (readinessMin + waitMin) * 60_000,
                      ).toISOString();
                      return (
                        <p className="text-[11px] font-semibold text-[#007A6A] tabular-nums">
                          Recommended Pickup Window: {formatLocal(recStart)} – {formatLocal(recEnd)}
                        </p>
                      );
                    })()}
                </div>
              )}

              {useManualTime && (
                <div className="max-w-xs space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Manual Arrival Date & Time
                  </label>
                  <Input
                    type="datetime-local"
                    value={manualArrivalLocal}
                    onChange={(e) => setManualArrivalLocal(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>

            {/* Step 2: Destination & Route Map — spacious 2-column desktop split */}
            <div className="space-y-3 border-t border-slate-100 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0B1426] text-[10px] font-bold text-white">
                    2
                  </span>
                  <label className="font-display flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                    <MapPin className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
                    Destination & Interactive Map
                  </label>
                </div>
                {placesMode === "mock" && <Badge variant="warning">Demo Maps</Badge>}
              </div>

              <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr] lg:items-start">
                <div className="space-y-3">
                  <div className="relative space-y-2">
                    <label htmlFor="destination-search" className="text-xs font-semibold text-[#0F172A]">
                      Search any address or landmark (Mumbai &amp; beyond)
                    </label>
                    <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                      <Input
                        id="destination-search"
                        value={destQuery}
                        onChange={(e) => {
                          geocodeAbortRef.current?.abort();
                          autocompleteAbortRef.current?.abort();
                          explicitSearchQueryRef.current = null;
                          setSuggestions([]);
                          routeAbortRef.current?.abort();
                          setDestinationBusy(false);
                          setRouteBusy(false);
                          setManualPin(false);
                          setDestinationMessage(null);
                          setDestQuery(e.target.value);
                          setSelectedDest(null);
                          setRouteEstimate(null);
                          setRouteError(null);
                          lastRouteKeyRef.current = null;
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (!destinationBusy && destQuery.trim().length >= 3) void handleSearch();
                          }
                        }}
                        placeholder="Society, street, landmark, city or PIN code"
                        autoComplete="off"
                        maxLength={250}
                        required
                      />
                      <Button
                        type="button"
                        disabled={destinationBusy || destQuery.trim().length < 3}
                        onClick={() => void handleSearch()}
                      >
                        {destinationBusy ? "Searching..." : "Search"}
                      </Button>
                    </div>
                    {destinationMessage && (
                      <p role="status" className="text-xs text-[#92400E]">
                        {destinationMessage}
                      </p>
                    )}
                    {placesMode === "mock" && (
                      <p className="text-xs text-[#92400E]">
                        Demo mode: address search is limited to sample places and routes are
                        illustrative. Use a pin, or enable live Geoapify for real addresses.
                      </p>
                    )}
                    {suggestions.length > 0 && (
                      <ul className="mt-1 max-h-52 overflow-auto rounded-xl border border-slate-200 bg-white shadow-aero-md">
                        {suggestions.map((s) => (
                          <li key={s.placeId} className="border-b border-slate-100 last:border-b-0">
                            <button
                              type="button"
                              onClick={() => void handleSelectSuggestion(s)}
                              className="w-full px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-[#F0FDFA]"
                            >
                              <p className="font-semibold text-[#0F172A]">{s.primaryText}</p>
                              <p className="mt-0.5 text-[#64748B]">{s.description}</p>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <details className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                    <summary className="cursor-pointer text-xs font-semibold text-[#475569]">
                      Enter latitude and longitude manually
                    </summary>
                    <div className="mt-2 flex flex-wrap gap-2 sm:flex-nowrap">
                      <Input
                        aria-label="Destination coordinates"
                        placeholder="19.4559, 72.8114"
                        value={coordinateInput}
                        onChange={(e) => setCoordinateInput(e.target.value)}
                      />
                      <Button type="button" variant="outline" onClick={selectEnteredCoordinates}>
                        Plot pin
                      </Button>
                    </div>
                  </details>

                  {manualPin && selectedDest && (
                    <div className="space-y-1">
                      <label htmlFor="pin-address" className="text-xs font-semibold text-[#0F172A]">
                        Drop-off address or landmark (optional correction)
                      </label>
                      <Input
                        id="pin-address"
                        value={selectedDest.address}
                        maxLength={300}
                        disabled={destinationBusy}
                        onChange={(e) => {
                          setSelectedDest({ ...selectedDest, address: e.target.value });
                          setDestQuery(e.target.value);
                        }}
                      />
                    </div>
                  )}

                  {routeBusy && (
                    <p role="status" className="text-xs text-[#64748B]">
                      Calculating driving route…
                    </p>
                  )}

                  {selectedDest && routeError && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
                    >
                      <span>
                        <strong>Route unavailable:</strong> {routeError}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={routeBusy}
                        onClick={() =>
                          void refreshRoute(
                            terminalCode,
                            selectedDest.latitude,
                            selectedDest.longitude,
                            { force: true },
                          )
                        }
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        {routeBusy ? "Retrying..." : "Retry Route"}
                      </Button>
                    </div>
                  )}

                  {selectedDest && routeEstimate && (
                    <div className="space-y-2 rounded-xl border border-teal-200 bg-[#F0FDFA] p-3.5 text-xs">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                          <Route className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
                          BOM {routeEstimate.originTerminal} → {selectedDest.address}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums sm:grid-cols-3">
                        <div className="rounded-lg bg-white px-2.5 py-2">
                          <p className="text-[10px] text-[#64748B]">Distance</p>
                          <p className="font-bold text-[#0F172A]">
                            {(routeEstimate.distanceMeters / 1000).toFixed(1)} km
                          </p>
                        </div>
                        <div className="rounded-lg bg-white px-2.5 py-2">
                          <p className="text-[10px] text-[#64748B]">Est. Drive</p>
                          <p className="font-bold text-[#0F172A]">
                            ~{Math.round(routeEstimate.durationSeconds / 60)} min
                          </p>
                        </div>
                        {soloEstimatePaise !== null && (
                          <div className="col-span-2 rounded-lg bg-white px-2.5 py-2 sm:col-span-1">
                            <p className="text-[10px] text-[#64748B]">Est. Solo Sedan</p>
                            <p className="font-bold text-[#0F766E]">
                              {formatPaiseToInr(soloEstimatePaise)}
                            </p>
                          </div>
                        )}
                      </div>
                      <p className="text-[11px] text-[#475569]">
                        {routeEstimate.estimationNote} Final locked shared fare is computed on
                        matching.
                      </p>
                    </div>
                  )}
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <TripRouteMap
                    terminalCode={terminalCode}
                    destination={
                      selectedDest
                        ? {
                            latitude: selectedDest.latitude,
                            longitude: selectedDest.longitude,
                            label: selectedDest.address,
                          }
                        : null
                    }
                    routeCoordinates={routeEstimate?.coordinates}
                    attribution={routeEstimate?.attribution}
                    mockRoute={routeEstimate?.providerMode === "mock"}
                    onSelectCoordinates={(lat, lng) => void handleMapClick(lat, lng)}
                  />
                </div>
              </div>
            </div>

            {/* Step 3: Seats, Luggage & Pooling Limits */}
            <div className="space-y-4 border-t border-slate-100 pt-5">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0B1426] text-[10px] font-bold text-[#38BDF8]">
                  3
                </span>
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-[#0B1426]">
                  Seats, Luggage & Pooling Limits
                </h3>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Seats Needed (1–4)</label>
                  <Input
                    type="number"
                    min={1}
                    max={4}
                    value={seatCount}
                    onChange={(e) => setSeatCount(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Luggage Pieces (0–6)</label>
                  <Input
                    type="number"
                    min={0}
                    max={6}
                    value={luggageCount}
                    onChange={(e) => setLuggageCount(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Luggage Size</label>
                  <select
                    className="h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-[#0B1426] focus:border-[#00BFA6] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]/40"
                    value={luggageSize}
                    onChange={(e) => setLuggageSize(e.target.value as LuggageSize)}
                  >
                    {LUGGAGE_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Pickup Readiness (min after landing)
                  </label>
                  <Input
                    type="number"
                    min={10}
                    max={180}
                    value={pickupReadinessMinutes}
                    onChange={(e) => setPickupReadinessMinutes(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Max Waiting Time (min)
                  </label>
                  <Input
                    type="number"
                    min={10}
                    max={180}
                    value={maxWaitingMinutes}
                    onChange={(e) => setMaxWaitingMinutes(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Max Extra Travel Time (min)
                  </label>
                  <Input
                    type="number"
                    min={5}
                    max={120}
                    value={maxAdditionalTravelMinutes}
                    onChange={(e) => setMaxAdditionalTravelMinutes(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3 items-end">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Passenger Matching Preference
                  </label>
                  <select
                    className="h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-[#0B1426] focus:border-[#00BFA6] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]/40"
                    value={matchingPreference}
                    onChange={(e) => setMatchingPreference(e.target.value as MatchingPreference)}
                  >
                    <option value="SAME_OR_DIFFERENT_FLIGHT">
                      Same or Different Flights (Recommended)
                    </option>
                    <option value="SAME_FLIGHT_ONLY">Same Flight Only</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">
                    Max Co-Passengers (1–5)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={5}
                    value={maxCoPassengers}
                    onChange={(e) => setMaxCoPassengers(e.target.value)}
                    required
                  />
                </div>
                <div className="flex flex-col gap-2 text-xs">
                  <label className="flex items-center gap-2 font-medium text-[#0B1426]">
                    <input
                      type="checkbox"
                      checked={optInPooling}
                      onChange={(e) => setOptInPooling(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#00897B] focus:ring-[#38BDF8]"
                    />
                    Opt in to shared cab pooling
                  </label>
                  <label className="flex flex-col gap-1 text-slate-600">
                    <span className="font-medium text-[#0B1426]">AeroShield Safety Preference</span>
                    <select
                      value={safetyPreference}
                      onChange={(e) => {
                        const next = e.target.value as SafetyPoolingPreference;
                        setSafetyPreference(next);
                        setWomenOnlyPreference(requiresWomenOnlyPool(next));
                      }}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-[#0B1426]"
                    >
                      {SAFETY_POOLING_PREFERENCES.map((pref) => (
                        <option key={pref} value={pref}>
                          {SAFETY_POOLING_PREFERENCE_LABELS[pref]}
                        </option>
                      ))}
                    </select>
                    {womenOnlyPreference && (
                      <span className="text-[10px] text-amber-700">
                        Requires verified eligibility in AeroShield Settings below.
                      </span>
                    )}
                  </label>
                  <label className="flex items-center gap-2 text-slate-600">
                    <input
                      type="checkbox"
                      checked={noSoloLegPreference}
                      onChange={(e) => setNoSoloLegPreference(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#00897B] focus:ring-[#38BDF8]"
                    />
                    No solo journey segment (do not drop me last alone)
                  </label>
                  <label className="flex items-center gap-2 text-slate-600">
                    <input
                      type="checkbox"
                      checked={allowCrossTerminal}
                      onChange={(e) => setAllowCrossTerminal(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#00897B] focus:ring-[#38BDF8]"
                    />
                    Allow cross-terminal (T1/T2) match
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
              <p className="text-xs font-semibold text-[#0B1426]">
                Optional Proof of Flight Travel (Boarding-Pass Consent)
              </p>
              <p className="text-[11px] text-slate-600">
                Separate from Account Identity Verification. Your boarding-pass reference is
                one-way SHA-256 hashed; raw barcode or PNR data is never stored.
              </p>
              <label className="flex items-center gap-2 text-xs text-[#0B1426]">
                <input
                  type="checkbox"
                  checked={boardingPassConsent}
                  onChange={(e) => setBoardingPassConsent(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#00897B] focus:ring-[#38BDF8]"
                />
                I consent to submitting a hashed confirmation reference as proof of travel.
              </label>
              {boardingPassConsent && (
                <Input
                  value={boardingPassRef}
                  onChange={(e) => setBoardingPassRef(e.target.value)}
                  placeholder="Optional boarding-pass/PNR confirmation ref"
                  className="max-w-xs bg-white"
                />
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="teal" size="lg" disabled={busy}>
                {busy
                  ? "Saving..."
                  : editingTripId
                    ? "Save Trip Updates"
                    : "Register Arrival Trip"}
              </Button>
              {editingTripId && (
                <Button type="button" variant="outline" size="lg" onClick={resetForm}>
                  Cancel Edit
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="overflow-hidden border-slate-200/90 shadow-aero">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <CardTitle className="text-[#0B1426]">Your Airport Trip Requests</CardTitle>
          <CardDescription>
            Edit, refresh flight delay windows, or cancel unmatched requests.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-5">
          {trips.length === 0 ? (
            <StateBanner
              kind="empty"
              message="No trip requests registered yet. Complete the form above to add your Mumbai Airport arrival."
            />
          ) : (
            trips.map((trip) => (
              <div
                key={trip.id}
                className="aero-card-hover space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-bold text-[#0B1426]">
                      {trip.flightNumber} → {trip.destinationAddress}
                    </span>
                    <Badge
                      variant={
                        trip.status === "CANCELLED"
                          ? "danger"
                          : trip.status === "MATCHED"
                            ? "teal"
                            : "sky"
                      }
                    >
                      {trip.status}
                    </Badge>
                    <Badge variant={trip.delayMinutes > 0 ? "warning" : "outline"}>
                      {trip.flightStatus}
                      {trip.delayMinutes > 0 ? ` (+${trip.delayMinutes}m)` : ""}
                    </Badge>
                    <Badge variant="secondary">Travel Proof: {trip.travelProofStatus}</Badge>
                  </div>
                  <span className="text-slate-500">
                    BOM {trip.terminalCode} • {trip.arrivalTimeSource} ({trip.flightProviderMode})
                  </span>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 tabular-nums">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                    Pickup: {formatLocal(trip.pickupWindowStart)} –{" "}
                    {formatLocal(trip.pickupWindowEnd)}
                  </span>
                  <span>
                    Route: {(trip.routeDistanceMeters / 1000).toFixed(1)} km (~
                    {Math.round(trip.routeDurationSeconds / 60)} min)
                  </span>
                  <span>
                    {trip.seatCount} seat(s) • {trip.luggageCount} {trip.luggageSize} bag(s)
                  </span>
                  <span>
                    Max extra travel: {trip.maxAdditionalTravelMinutes}m •{" "}
                    {trip.matchingPreference === "SAME_FLIGHT_ONLY"
                      ? "Same flight only"
                      : "Same/different flights"}
                  </span>
                </div>

                {trip.status === "MATCHED" && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rowBusyId === trip.id}
                      onClick={() => void handleRefreshFlight(trip.id)}
                    >
                      <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" />
                      Check Flight Advisory
                    </Button>
                  </div>
                )}

                {trip.status === "UNMATCHED" && (
                  <>
                    <AeroShieldTripCompanions tripId={trip.id} seatCount={trip.seatCount} />
                    <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="teal"
                      disabled={rowBusyId === trip.id}
                      onClick={() => {
                        setMatchingTripId(trip.id);
                        setActiveTab("matches");
                      }}
                    >
                      <Users className="mr-1 h-3 w-3" aria-hidden="true" />
                      Find Matches
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rowBusyId === trip.id}
                      onClick={() => startEdit(trip)}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rowBusyId === trip.id}
                      onClick={() => void handleRefreshFlight(trip.id)}
                    >
                      <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" />
                      Refresh Flight
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={rowBusyId === trip.id}
                      onClick={() => setPendingCancelTripId(trip.id)}
                    >
                      <Trash2 className="mr-1 h-3 w-3" aria-hidden="true" />
                      Cancel
                    </Button>
                  </div>
                  </>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
        </div>
      )}

      {activeTab === "matches" && (
      <div id="matches" className="scroll-mt-32">
        <PassengerMatchesPanel
        verificationStatus={verificationStatus}
        selectedTripId={matchingTripId}
        initialMatchGroups={matchGroups}
        onBookingCreated={(booking) => {
          setBookings((prev) => [booking, ...prev]);
          setActiveTab("bookings");
        }}
        onMatchesChanged={() => {
          void (async () => {
            try {
              const token = await getToken();
              const [tripsData, matchesData, bookingsData] = await Promise.all([
                apiFetch<{ success: true; trips: PassengerTripDto[] }>("/passenger/trips", {
                  token,
                }),
                apiFetch<{ success: true; matchGroups: MatchGroupDto[] }>("/passenger/matches", {
                  token,
                }),
                apiFetch<{ success: true; bookings: RideBookingDto[] }>("/passenger/bookings", {
                  token,
                }),
              ]);
              setTrips(tripsData.trips);
              setMatchGroups(matchesData.matchGroups);
              setBookings(bookingsData.bookings);
              setMatchingTripId(null);
            } catch {
              // ignore background refresh errors
            }
          })();
        }}
      />
      </div>
      )}

      {activeTab === "bookings" && (
      <div id="bookings" className="scroll-mt-32">
        <PassengerBookingsPanel
        initialBookings={bookings}
        onBookingsChanged={() => {
          void (async () => {
            try {
              const token = await getToken();
              const [tripsData, bookingsData] = await Promise.all([
                apiFetch<{ success: true; trips: PassengerTripDto[] }>("/passenger/trips", {
                  token,
                }),
                apiFetch<{ success: true; bookings: RideBookingDto[] }>("/passenger/bookings", {
                  token,
                }),
              ]);
              setTrips(tripsData.trips);
              setBookings(bookingsData.bookings);
            } catch {
              // ignore background refresh errors
            }
          })();
        }}
      />
      </div>
      )}

      {activeTab === "safety" && safetySlot}
      {activeTab === "profile" && profileSlot}

      <ConfirmDialog
        open={Boolean(pendingCancelTripId)}
        title="Cancel trip request?"
        description="This unmatched arrival trip will be marked cancelled and removed from ride matching."
        confirmLabel="Cancel Trip"
        cancelLabel="Keep Trip"
        destructive
        busy={Boolean(pendingCancelTripId && rowBusyId === pendingCancelTripId)}
        onCancel={() => setPendingCancelTripId(null)}
        onConfirm={() => {
          const id = pendingCancelTripId;
          setPendingCancelTripId(null);
          if (id) void handleCancel(id);
        }}
      />
    </div>
  );
}

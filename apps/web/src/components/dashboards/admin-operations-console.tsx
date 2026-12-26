"use client";

import {
  formatPaiseToInr,
  type AdminAirportZoneDto,
  type AdminAuditLogDto,
  type AdminBusinessAnalyticsDto,
  type AdminIncidentItemDto,
  type AdminLiveDriverDto,
  type AdminPaymentDisputeDto,
  type AdminPricingRuleDto,
  type AdminRideMonitorDto,
  type AdminVehicleRecordDto,
  type AdminVerificationRecordDto,
  type PaginatedResultDto,
} from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import {
  AlertTriangle,
  BarChart3,
  Car,
  ClipboardList,
  CreditCard,
  IndianRupee,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { AdminAeroShieldPanel } from "@/components/dashboards/admin-aeroshield-panel";
import { AdminReconciliationPanel } from "@/components/dashboards/admin-reconciliation-panel";
import { HorizontalBarChart, MetricTile, StateBanner } from "@/components/ui/aero-primitives";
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
import { apiFetch } from "@/lib/api-client";

type AdminTab =
  | "analytics"
  | "verifications"
  | "vehicles"
  | "airports"
  | "rides"
  | "pricing"
  | "payments"
  | "incidents"
  | "audit";

const TABS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "verifications", label: "Verifications", icon: Users },
  { id: "vehicles", label: "Vehicles", icon: Car },
  { id: "airports", label: "Airports & Zones", icon: MapPin },
  { id: "rides", label: "Rides & Drivers", icon: ShieldCheck },
  { id: "pricing", label: "Pricing Rules", icon: IndianRupee },
  { id: "payments", label: "Payments & Disputes", icon: CreditCard },
  { id: "incidents", label: "Safety & Complaints", icon: AlertTriangle },
  { id: "audit", label: "Audit Logs", icon: ClipboardList },
];

function Pager({
  page,
  totalPages,
  total,
  onChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  onChange: (nextPage: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
      <span>
        {total} record(s) • Page {page} of {totalPages}
      </span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

const selectCls =
  "h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-[#0B1426] focus:border-[#00BFA6] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]/40";

export function AdminOperationsConsole({
  initialPassengerCounts,
  initialDriverCounts,
}: {
  initialPassengerCounts: { PENDING: number; VERIFIED: number; REJECTED: number };
  initialDriverCounts: { PENDING: number; VERIFIED: number; REJECTED: number };
}) {
  const { getToken } = useSupabaseAuth();
  const [tab, setTab] = useState<AdminTab>("analytics");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Analytics
  const [analytics, setAnalytics] = useState<AdminBusinessAnalyticsDto | null>(null);
  const [analyticsFrom, setAnalyticsFrom] = useState("");
  const [analyticsTo, setAnalyticsTo] = useState("");

  // Verifications
  const [verKind, setVerKind] = useState<"passenger" | "driver">("passenger");
  const [verStatus, setVerStatus] = useState("");
  const [verState, setVerState] = useState<"all" | "active" | "suspended">("all");
  const [verSearch, setVerSearch] = useState("");
  const [verPage, setVerPage] = useState(1);
  const [verData, setVerData] = useState<PaginatedResultDto<AdminVerificationRecordDto> | null>(null);
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});

  // Vehicles
  const [vehCategory, setVehCategory] = useState("");
  const [vehStatus, setVehStatus] = useState("");
  const [vehSearch, setVehSearch] = useState("");
  const [vehPage, setVehPage] = useState(1);
  const [vehData, setVehData] = useState<PaginatedResultDto<AdminVehicleRecordDto> | null>(null);
  const [editingVehicle, setEditingVehicle] = useState<AdminVehicleRecordDto | null>(null);
  const [vehReason, setVehReason] = useState("Admin vehicle & capacity review");

  // Airports & Zones
  const [zoneSearch, setZoneSearch] = useState("");
  const [zonePage, setZonePage] = useState(1);
  const [zoneData, setZoneData] = useState<PaginatedResultDto<AdminAirportZoneDto> | null>(null);
  const [newZone, setNewZone] = useState({
    airportCode: "BOM",
    terminalCode: "",
    name: "",
    terminalType: "INTERNATIONAL" as "DOMESTIC" | "INTERNATIONAL" | "MIXED",
    pickupZoneLabel: "",
    latitude: "19.0968",
    longitude: "72.8744",
  });

  // Rides & Drivers
  const [ridesActiveOnly, setRidesActiveOnly] = useState(true);
  const [ridesStatus, setRidesStatus] = useState("");
  const [ridesTerminal, setRidesTerminal] = useState("");
  const [ridesSearch, setRidesSearch] = useState("");
  const [ridesPage, setRidesPage] = useState(1);
  const [ridesSummary, setRidesSummary] = useState({
    activeRides: 0,
    onlineDrivers: 0,
    onTripDrivers: 0,
  });
  const [ridesData, setRidesData] = useState<PaginatedResultDto<AdminRideMonitorDto> | null>(null);
  const [driversData, setDriversData] = useState<PaginatedResultDto<AdminLiveDriverDto> | null>(null);
  const [driverPage, setDriverPage] = useState(1);

  // Pricing
  const [pricingRules, setPricingRules] = useState<AdminPricingRuleDto[]>([]);
  const [pricingDrafts, setPricingDrafts] = useState<Record<string, AdminPricingRuleDto>>({});
  const [pricingReason, setPricingReason] = useState("Updated BOM operator fare schedule");

  // Disputes
  const [disputeStatus, setDisputeStatus] = useState("");
  const [disputeSearch, setDisputeSearch] = useState("");
  const [disputePage, setDisputePage] = useState(1);
  const [disputeData, setDisputeData] = useState<PaginatedResultDto<AdminPaymentDisputeDto> | null>(null);
  const [newDispute, setNewDispute] = useState({ paymentId: "", reason: "" });

  // Incidents
  const [incType, setIncType] = useState<"all" | "sos" | "complaints">("all");
  const [incCategory, setIncCategory] = useState("");
  const [incSearch, setIncSearch] = useState("");
  const [incPage, setIncPage] = useState(1);
  const [incData, setIncData] = useState<PaginatedResultDto<AdminIncidentItemDto> | null>(null);

  // Audit logs
  const [auditAction, setAuditAction] = useState("");
  const [auditEntity, setAuditEntity] = useState("");
  const [auditSearch, setAuditSearch] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const [auditData, setAuditData] = useState<PaginatedResultDto<AdminAuditLogDto> | null>(null);

  const loadAnalytics = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams();
    if (analyticsFrom) qs.set("from", new Date(analyticsFrom).toISOString());
    if (analyticsTo) qs.set("to", new Date(analyticsTo).toISOString());
    const res = await apiFetch<AdminBusinessAnalyticsDto>(
      `/admin/analytics${qs.toString() ? `?${qs.toString()}` : ""}`,
      { token },
    );
    setAnalytics(res);
  }, [getToken, analyticsFrom, analyticsTo]);

  const loadVerifications = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams({
      kind: verKind,
      accountState: verState,
      page: String(verPage),
      pageSize: "10",
    });
    if (verStatus) qs.set("status", verStatus);
    if (verSearch.trim()) qs.set("search", verSearch.trim());
    const res = await apiFetch<{ success: true } & PaginatedResultDto<AdminVerificationRecordDto>>(
      `/admin/verifications?${qs.toString()}`,
      { token },
    );
    setVerData(res);
  }, [getToken, verKind, verStatus, verState, verSearch, verPage]);

  const loadVehicles = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams({ page: String(vehPage), pageSize: "10" });
    if (vehCategory) qs.set("category", vehCategory);
    if (vehStatus) qs.set("status", vehStatus);
    if (vehSearch.trim()) qs.set("search", vehSearch.trim());
    const res = await apiFetch<{ success: true } & PaginatedResultDto<AdminVehicleRecordDto>>(
      `/admin/vehicles?${qs.toString()}`,
      { token },
    );
    setVehData(res);
  }, [getToken, vehCategory, vehStatus, vehSearch, vehPage]);

  const loadZones = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams({ page: String(zonePage), pageSize: "10" });
    if (zoneSearch.trim()) qs.set("search", zoneSearch.trim());
    const res = await apiFetch<{ success: true } & PaginatedResultDto<AdminAirportZoneDto>>(
      `/admin/airports/zones?${qs.toString()}`,
      { token },
    );
    setZoneData(res);
  }, [getToken, zoneSearch, zonePage]);

  const loadRidesAndDrivers = useCallback(async () => {
    const token = await getToken();
    const rqs = new URLSearchParams({
      activeOnly: String(ridesActiveOnly),
      page: String(ridesPage),
      pageSize: "10",
    });
    if (ridesStatus) rqs.set("status", ridesStatus);
    if (ridesTerminal) rqs.set("terminalCode", ridesTerminal);
    if (ridesSearch.trim()) rqs.set("search", ridesSearch.trim());

    const dqs = new URLSearchParams({ page: String(driverPage), pageSize: "10" });
    if (ridesTerminal) dqs.set("terminalCode", ridesTerminal);

    const [rRes, dRes] = await Promise.all([
      apiFetch<{
        success: true;
        summary: { activeRides: number; onlineDrivers: number; onTripDrivers: number };
        rides: PaginatedResultDto<AdminRideMonitorDto>;
      }>(`/admin/rides?${rqs.toString()}`, { token }),
      apiFetch<{ success: true } & PaginatedResultDto<AdminLiveDriverDto>>(
        `/admin/drivers/live?${dqs.toString()}`,
        { token },
      ),
    ]);
    setRidesSummary(rRes.summary);
    setRidesData(rRes.rides);
    setDriversData(dRes);
  }, [getToken, ridesActiveOnly, ridesStatus, ridesTerminal, ridesSearch, ridesPage, driverPage]);

  const loadPricing = useCallback(async () => {
    const token = await getToken();
    const res = await apiFetch<{ success: true; rules: AdminPricingRuleDto[] }>(
      "/admin/pricing-rules",
      { token },
    );
    setPricingRules(res.rules);
    const drafts: Record<string, AdminPricingRuleDto> = {};
    for (const r of res.rules) drafts[r.vehicleCategory] = { ...r };
    setPricingDrafts(drafts);
  }, [getToken]);

  const loadDisputes = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams({ page: String(disputePage), pageSize: "10" });
    if (disputeStatus) qs.set("status", disputeStatus);
    if (disputeSearch.trim()) qs.set("search", disputeSearch.trim());
    const res = await apiFetch<{ success: true } & PaginatedResultDto<AdminPaymentDisputeDto>>(
      `/admin/disputes?${qs.toString()}`,
      { token },
    );
    setDisputeData(res);
  }, [getToken, disputeStatus, disputeSearch, disputePage]);

  const loadIncidents = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams({ type: incType, page: String(incPage), pageSize: "10" });
    if (incCategory) qs.set("category", incCategory);
    if (incSearch.trim()) qs.set("search", incSearch.trim());
    const res = await apiFetch<{ success: true } & PaginatedResultDto<AdminIncidentItemDto>>(
      `/admin/incidents?${qs.toString()}`,
      { token },
    );
    setIncData(res);
  }, [getToken, incType, incCategory, incSearch, incPage]);

  const loadAuditLogs = useCallback(async () => {
    const token = await getToken();
    const qs = new URLSearchParams({ page: String(auditPage), pageSize: "15" });
    if (auditAction.trim()) qs.set("action", auditAction.trim());
    if (auditEntity.trim()) qs.set("entityType", auditEntity.trim());
    if (auditSearch.trim()) qs.set("search", auditSearch.trim());
    const res = await apiFetch<{ success: true } & PaginatedResultDto<AdminAuditLogDto>>(
      `/admin/audit-logs?${qs.toString()}`,
      { token },
    );
    setAuditData(res);
  }, [getToken, auditAction, auditEntity, auditSearch, auditPage]);

  const refreshActiveTab = useCallback(async () => {
    setError(null);
    try {
      if (tab === "analytics") await loadAnalytics();
      else if (tab === "verifications") await loadVerifications();
      else if (tab === "vehicles") await loadVehicles();
      else if (tab === "airports") await loadZones();
      else if (tab === "rides") await loadRidesAndDrivers();
      else if (tab === "pricing") await loadPricing();
      else if (tab === "payments") await loadDisputes();
      else if (tab === "incidents") await loadIncidents();
      else if (tab === "audit") await loadAuditLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin data.");
    }
  }, [
    tab,
    loadAnalytics,
    loadVerifications,
    loadVehicles,
    loadZones,
    loadRidesAndDrivers,
    loadPricing,
    loadDisputes,
    loadIncidents,
    loadAuditLogs,
  ]);

  useEffect(() => {
    void refreshActiveTab();
  }, [refreshActiveTab]);

  async function mutate(key: string, path: string, init: RequestInit, successMsg: string) {
    setBusyKey(key);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch(path, { ...init, token });
      setNotice(successMsg);
      await refreshActiveTab();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          label="Passenger Verification"
          value={initialPassengerCounts.VERIFIED}
          sublabel={`Pending: ${initialPassengerCounts.PENDING} • Rejected: ${initialPassengerCounts.REJECTED}`}
          tone="teal"
        />
        <MetricTile
          label="Driver Verification"
          value={initialDriverCounts.VERIFIED}
          sublabel={`Pending: ${initialDriverCounts.PENDING} • Rejected: ${initialDriverCounts.REJECTED}`}
          tone="sky"
        />
        <MetricTile
          label="Live Operations"
          value={analytics?.activeRides ?? ridesSummary.activeRides}
          sublabel={`Online drivers: ${ridesSummary.onlineDrivers}`}
          tone="navy"
        />
        <MetricTile
          label="Matching Success Rate"
          value={
            analytics?.matchingSuccessRatePercent !== null &&
            analytics?.matchingSuccessRatePercent !== undefined
              ? `${analytics.matchingSuccessRatePercent}%`
              : "—"
          }
          sublabel={
            analytics?.matchingSuccessRatePercent !== null &&
            analytics?.matchingSuccessRatePercent !== undefined
              ? `${analytics.matchedOrCompletedTrips}/${analytics.totalTrips} pooling trips`
              : "No pooling data yet"
          }
        />
      </div>

      {/* Stripe-style responsive ops layout: sticky 220px left rail on desktop, horizontal scroll on mobile */}
      <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start">
        <aside className="rounded-xl border border-slate-200/90 bg-white p-2 shadow-aero lg:sticky lg:top-16">
          <div
            role="tablist"
            aria-label="Administrator operations navigation"
            className="flex flex-nowrap items-center gap-1 overflow-x-auto lg:flex-col lg:items-stretch lg:overflow-visible"
          >
            {TABS.map(({ id, label, icon: Icon }) => {
              const selected = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setTab(id);
                  }}
                  className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    selected
                      ? "bg-[#0B1426] text-white"
                      : "text-[#475569] hover:bg-slate-100 hover:text-[#0F172A]"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${selected ? "text-teal-300" : "text-slate-400"}`}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => void refreshActiveTab()}
              className="ml-auto inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-100 lg:ml-0 lg:mt-2 lg:justify-center"
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </aside>

        <div className="min-w-0 space-y-4">
      {error && <StateBanner kind="error" message={error} />}
      {notice && <StateBanner kind="success" message={notice} />}

      {tab === "analytics" && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Business Analytics (Database-Derived)</CardTitle>
                  <CardDescription>
                    Every figure is computed live from PostgreSQL records. Null indicates zero
                    eligible samples — no simulated metrics.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="date"
                    className="h-8 w-36 text-xs"
                    value={analyticsFrom}
                    onChange={(e) => setAnalyticsFrom(e.target.value)}
                  />
                  <Input
                    type="date"
                    className="h-8 w-36 text-xs"
                    value={analyticsTo}
                    onChange={(e) => setAnalyticsTo(e.target.value)}
                  />
                  <Button size="sm" variant="outline" onClick={() => void loadAnalytics()}>
                    Apply
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!analytics ? (
                <StateBanner kind="loading" message="Loading real database metrics..." />
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <MetricTile
                      label="Passengers"
                      value={analytics.totalPassengers}
                      sublabel={`Active: ${analytics.activePassengers}`}
                    />
                    <MetricTile
                      label="Drivers"
                      value={analytics.totalDrivers}
                      sublabel={`Verified: ${analytics.verifiedDrivers}`}
                      tone="sky"
                    />
                    <MetricTile
                      label="Completed / Cancelled"
                      value={`${analytics.completedRides} / ${analytics.cancelledRides}`}
                      sublabel={`Active: ${analytics.activeRides}`}
                    />
                    <MetricTile
                      label="Matching Success Rate"
                      value={
                        analytics.matchingSuccessRatePercent !== null
                          ? `${analytics.matchingSuccessRatePercent}%`
                          : "—"
                      }
                      sublabel={`${analytics.matchedOrCompletedTrips} / ${analytics.totalTrips} pooling trips`}
                      tone="teal"
                    />
                    <MetricTile
                      label="Avg Waiting Time"
                      value={
                        analytics.averageWaitingMinutes !== null
                          ? `${analytics.averageWaitingMinutes} min`
                          : "—"
                      }
                      sublabel={`Samples: ${analytics.waitingSampleCount}`}
                    />
                    <MetricTile
                      label="Avg Passenger Savings"
                      value={
                        analytics.averagePassengerSavingsPaise !== null
                          ? formatPaiseToInr(analytics.averagePassengerSavingsPaise)
                          : "—"
                      }
                      sublabel={
                        analytics.averagePassengerSavingsPercent !== null
                          ? `${analytics.averagePassengerSavingsPercent}% avg`
                          : "0 samples"
                      }
                      tone="teal"
                    />
                    <MetricTile
                      label="Avg Vehicle Occupancy"
                      value={
                        analytics.averageVehicleOccupancyPercent !== null
                          ? `${analytics.averageVehicleOccupancyPercent}%`
                          : "—"
                      }
                      sublabel={`Confirmed rides: ${analytics.occupancySampleCount}`}
                    />
                    <MetricTile
                      label="Gross Booking Value"
                      value={formatPaiseToInr(analytics.grossBookingValuePaise)}
                      sublabel={`Refunded: ${formatPaiseToInr(analytics.refundedTotalPaise)}`}
                      tone="navy"
                    />
                    <MetricTile
                      label="Platform Gross Commission"
                      value={formatPaiseToInr(analytics.platformGrossCommissionPaise)}
                      tone="sky"
                    />
                    <MetricTile
                      label="Driver Payouts"
                      value={formatPaiseToInr(analytics.driverPayouts.totalPaise)}
                      sublabel={`Settled: ${formatPaiseToInr(analytics.driverPayouts.settledPaise)} • Deferred: ${formatPaiseToInr(analytics.driverPayouts.deferredOrPendingPaise)}`}
                    />
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <HorizontalBarChart
                      title="Top Demand Routes (Live Volume)"
                      subtitle="Trip requests grouped by BOM terminal and general destination area."
                      emptyMessage="No trip requests recorded yet."
                      items={analytics.topDemandRoutes.slice(0, 6).map((r) => ({
                        key: `${r.airportCode}:${r.terminalCode}:${r.generalArea}`,
                        label: `${r.airportCode} ${r.terminalCode} → ${r.generalArea}`,
                        value: r.tripCount,
                        displayValue: `${r.tripCount} trip${r.tripCount === 1 ? "" : "s"} (${r.completedCount} done)`,
                        color: r.completedCount > 0 ? "teal" : "sky",
                      }))}
                    />

                    <HorizontalBarChart
                      title="Marketplace Revenue Split"
                      subtitle="Integer-paise ledger breakdown from PostgreSQL payment records."
                      emptyMessage="No captured payment volume recorded yet."
                      items={[
                        {
                          key: "gbv",
                          label: "Gross Booking Value",
                          value: analytics.grossBookingValuePaise,
                          displayValue: formatPaiseToInr(analytics.grossBookingValuePaise),
                          color: "navy",
                        },
                        {
                          key: "payouts",
                          label: "Driver Payouts",
                          value: analytics.driverPayouts.totalPaise,
                          displayValue: formatPaiseToInr(analytics.driverPayouts.totalPaise),
                          color: "emerald",
                        },
                        {
                          key: "commission",
                          label: "Platform Commission",
                          value: analytics.platformGrossCommissionPaise,
                          displayValue: formatPaiseToInr(analytics.platformGrossCommissionPaise),
                          color: "teal",
                        },
                        {
                          key: "refunds",
                          label: "Refunded Total",
                          value: analytics.refundedTotalPaise,
                          displayValue: formatPaiseToInr(analytics.refundedTotalPaise),
                          color: "slate",
                        },
                      ]}
                    />
                  </div>

                  <div>
                    <h3 className="mb-2 font-display text-sm font-bold text-[#0B1426]">
                      Highest-Demand Routes
                    </h3>
                    {analytics.topDemandRoutes.length === 0 ? (
                      <StateBanner kind="empty" message="No trip requests recorded yet." />
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            <tr>
                              <th className="px-3 py-2.5">Airport / Terminal</th>
                              <th className="px-3 py-2.5">General Area</th>
                              <th className="px-3 py-2.5 text-right">Requests</th>
                              <th className="px-3 py-2.5 text-right">Completed</th>
                              <th className="px-3 py-2.5 text-right">Cancelled</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
                            {analytics.topDemandRoutes.map((r) => (
                              <tr
                                key={`${r.airportCode}:${r.terminalCode}:${r.generalArea}`}
                                className="hover:bg-slate-50/80"
                              >
                                <td className="px-3 py-2.5 font-semibold text-[#0B1426]">
                                  {r.airportCode} {r.terminalCode}
                                </td>
                                <td className="px-3 py-2.5 text-slate-700">{r.generalArea}</td>
                                <td className="px-3 py-2.5 text-right font-medium text-[#0B1426]">
                                  {r.tripCount}
                                </td>
                                <td className="px-3 py-2.5 text-right text-[#15803D]">
                                  {r.completedCount}
                                </td>
                                <td className="px-3 py-2.5 text-right text-slate-500">
                                  {r.cancelledCount}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "verifications" && (
        <Card>
          <CardHeader>
            <CardTitle>Passenger & Driver Verifications</CardTitle>
            <CardDescription>
              Document references and phone numbers are masked. Mock identities and expired driver
              documents cannot be approved.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={verKind === "passenger" ? "default" : "outline"}
                onClick={() => {
                  setVerKind("passenger");
                  setVerPage(1);
                }}
              >
                Passengers
              </Button>
              <Button
                size="sm"
                variant={verKind === "driver" ? "default" : "outline"}
                onClick={() => {
                  setVerKind("driver");
                  setVerPage(1);
                }}
              >
                Drivers
              </Button>
              <select
                className={selectCls}
                value={verStatus}
                onChange={(e) => {
                  setVerStatus(e.target.value);
                  setVerPage(1);
                }}
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="VERIFIED">VERIFIED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
              <select
                className={selectCls}
                value={verState}
                onChange={(e) => {
                  setVerState(e.target.value as "all" | "active" | "suspended");
                  setVerPage(1);
                }}
              >
                <option value="all">All Accounts</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
              <Input
                className="h-9 max-w-xs text-xs"
                placeholder="Search name, email, plate..."
                value={verSearch}
                onChange={(e) => {
                  setVerSearch(e.target.value);
                  setVerPage(1);
                }}
              />
            </div>

            {!verData ? (
              <p className="text-muted-foreground">Loading verification queue...</p>
            ) : verData.items.length === 0 ? (
              <p className="text-muted-foreground">No matching records.</p>
            ) : (
              <div className="space-y-2.5">
                {verData.items.map((item) => (
                  <div
                    key={item.profileId}
                    className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{item.fullName ?? "Unnamed"}</span>
                        <VerificationBadge status={item.status} />
                        {!item.isActive && <Badge variant="danger">SUSPENDED</Badge>}
                        {item.isMockIdentity && <Badge variant="secondary">MOCK</Badge>}
                        {item.hasExpiredDocuments && <Badge variant="danger">EXPIRED DOC</Badge>}
                      </div>
                      <p className="text-muted-foreground">
                        {item.email ?? "No email"} • {item.phoneMasked ?? "No phone"} •{" "}
                        {item.documentLabel}: {item.documentReferenceMasked}
                      </p>
                      {item.vehicleSummary && (
                        <p className="text-muted-foreground">{item.vehicleSummary}</p>
                      )}
                      {item.rejectionReason && (
                        <p className="text-red-700">Reason: {item.rejectionReason}</p>
                      )}
                      <Input
                        className="mt-1 h-8 max-w-md text-xs"
                        placeholder="Optional reason for reject / suspend / reactivate..."
                        value={reasonDrafts[item.profileId] ?? ""}
                        onChange={(e) =>
                          setReasonDrafts((prev) => ({
                            ...prev,
                            [item.profileId]: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          busyKey === item.profileId ||
                          item.isMockIdentity ||
                          item.hasExpiredDocuments
                        }
                        onClick={() =>
                          void mutate(
                            item.profileId,
                            `/admin/verifications/${item.kind}/${item.profileId}`,
                            { method: "PATCH", body: JSON.stringify({ status: "VERIFIED" }) },
                            `Approved ${item.kind} verification.`,
                          )
                        }
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busyKey === item.profileId}
                        onClick={() =>
                          void mutate(
                            item.profileId,
                            `/admin/verifications/${item.kind}/${item.profileId}`,
                            {
                              method: "PATCH",
                              body: JSON.stringify({
                                status: "REJECTED",
                                rejectionReason:
                                  reasonDrafts[item.profileId]?.trim() ||
                                  "Failed administrator verification review.",
                              }),
                            },
                            `Rejected ${item.kind} verification.`,
                          )
                        }
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyKey === `sus:${item.userId}`}
                        onClick={() =>
                          void mutate(
                            `sus:${item.userId}`,
                            `/admin/users/${item.userId}/suspension`,
                            {
                              method: "PATCH",
                              body: JSON.stringify({
                                suspended: item.isActive,
                                reason:
                                  reasonDrafts[item.profileId]?.trim() ||
                                  (item.isActive
                                    ? "Suspended by administrator"
                                    : "Reactivated by administrator"),
                              }),
                            },
                            item.isActive ? "Account suspended." : "Account reactivated.",
                          )
                        }
                      >
                        {item.isActive ? "Suspend" : "Reactivate"}
                      </Button>
                    </div>
                  </div>
                ))}
                <Pager
                  page={verData.page}
                  totalPages={verData.totalPages}
                  total={verData.total}
                  onChange={setVerPage}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {tab === "vehicles" && (
        <Card>
          <CardHeader>
            <CardTitle>Partner Vehicles & Compliance Documents</CardTitle>
            <CardDescription>
              Manage commercial vehicle categories, capacities, document expiry dates, and approval
              status.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <select
                className={selectCls}
                value={vehCategory}
                onChange={(e) => {
                  setVehCategory(e.target.value);
                  setVehPage(1);
                }}
              >
                <option value="">All Categories</option>
                <option value="SEDAN">SEDAN</option>
                <option value="SUV">SUV</option>
                <option value="XL_VAN">XL_VAN</option>
              </select>
              <select
                className={selectCls}
                value={vehStatus}
                onChange={(e) => {
                  setVehStatus(e.target.value);
                  setVehPage(1);
                }}
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="VERIFIED">VERIFIED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
              <Input
                className="h-9 max-w-xs text-xs"
                placeholder="Search plate, model, driver..."
                value={vehSearch}
                onChange={(e) => {
                  setVehSearch(e.target.value);
                  setVehPage(1);
                }}
              />
            </div>

            {editingVehicle && (
              <div className="space-y-2 rounded-lg border border-sky-300 bg-sky-50/50 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    Editing {editingVehicle.vehiclePlateNumber} ({editingVehicle.driverName ?? "Driver"})
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setEditingVehicle(null)}>
                    Close
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  <select
                    className={selectCls}
                    value={editingVehicle.vehicleCategory}
                    onChange={(e) =>
                      setEditingVehicle({
                        ...editingVehicle,
                        vehicleCategory: e.target.value as "SEDAN" | "SUV" | "XL_VAN",
                      })
                    }
                  >
                    <option value="SEDAN">SEDAN</option>
                    <option value="SUV">SUV</option>
                    <option value="XL_VAN">XL_VAN</option>
                  </select>
                  <Input
                    type="number"
                    min={1}
                    max={8}
                    className="h-9 text-xs"
                    placeholder="Seats"
                    value={editingVehicle.seatCapacity}
                    onChange={(e) =>
                      setEditingVehicle({ ...editingVehicle, seatCapacity: Number(e.target.value) })
                    }
                  />
                  <Input
                    type="number"
                    min={1}
                    max={12}
                    className="h-9 text-xs"
                    placeholder="Luggage"
                    value={editingVehicle.luggageCapacity}
                    onChange={(e) =>
                      setEditingVehicle({
                        ...editingVehicle,
                        luggageCapacity: Number(e.target.value),
                      })
                    }
                  />
                  <Input
                    className="h-9 text-xs"
                    placeholder="Terminal (T1/T2)"
                    value={editingVehicle.preferredTerminal}
                    onChange={(e) =>
                      setEditingVehicle({
                        ...editingVehicle,
                        preferredTerminal: e.target.value.toUpperCase(),
                      })
                    }
                  />
                  <Input
                    className="h-9 text-xs"
                    placeholder="Operator name"
                    value={editingVehicle.partnerOperatorName ?? ""}
                    onChange={(e) =>
                      setEditingVehicle({
                        ...editingVehicle,
                        partnerOperatorName: e.target.value || null,
                      })
                    }
                  />
                  <select
                    className={selectCls}
                    value={editingVehicle.verificationStatus}
                    onChange={(e) =>
                      setEditingVehicle({
                        ...editingVehicle,
                        verificationStatus: e.target.value as "PENDING" | "VERIFIED" | "REJECTED",
                      })
                    }
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="h-8 max-w-md text-xs"
                    placeholder="Audit reason (required)"
                    value={vehReason}
                    onChange={(e) => setVehReason(e.target.value)}
                  />
                  <Button
                    size="sm"
                    disabled={busyKey === "save-veh"}
                    onClick={() => {
                      const v = editingVehicle;
                      void mutate(
                        "save-veh",
                        `/admin/vehicles/${v.driverProfileId}`,
                        {
                          method: "PATCH",
                          body: JSON.stringify({
                            vehicleCategory: v.vehicleCategory,
                            seatCapacity: v.seatCapacity,
                            luggageCapacity: v.luggageCapacity,
                            preferredTerminal: v.preferredTerminal,
                            partnerOperatorName: v.partnerOperatorName,
                            verificationStatus: v.verificationStatus,
                            ...(v.verificationStatus === "REJECTED"
                              ? { rejectionReason: vehReason || "Vehicle check rejected" }
                              : {}),
                            reason: vehReason || "Admin vehicle update",
                          }),
                        },
                        `Updated vehicle ${v.vehiclePlateNumber}.`,
                      ).then(() => setEditingVehicle(null));
                    }}
                  >
                    Save Vehicle
                  </Button>
                </div>
              </div>
            )}

            {!vehData ? (
              <p className="text-muted-foreground">Loading vehicles...</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5">Vehicle</th>
                      <th className="px-3 py-2.5">Driver</th>
                      <th className="px-3 py-2.5">Capacity</th>
                      <th className="px-3 py-2.5">Docs</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {vehData.items.map((v) => (
                      <tr key={v.driverProfileId} className="border-t">
                        <td className="p-2">
                          <div className="font-semibold">
                            {v.vehicleCategory} • {v.vehiclePlateNumber}
                          </div>
                          <div className="text-muted-foreground">{v.vehicleMakeModel}</div>
                        </td>
                        <td className="p-2">
                          {v.driverName ?? "Unnamed"} ({v.preferredTerminal})
                        </td>
                        <td className="p-2">
                          {v.seatCapacity} seats / {v.luggageCapacity} bags
                        </td>
                        <td className="p-2">
                          <div>RC {v.rcReferenceMasked}</div>
                          <div className={v.hasExpiredDocuments ? "text-red-700" : "text-muted-foreground"}>
                            DL exp {v.licenseExpiryDate.slice(0, 10)}
                            {v.hasExpiredDocuments ? " (EXPIRED)" : ""}
                          </div>
                        </td>
                        <td className="p-2">
                          <VerificationBadge status={v.verificationStatus} />
                        </td>
                        <td className="p-2 text-right">
                          <Button size="sm" variant="outline" onClick={() => setEditingVehicle(v)}>
                            Edit
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {vehData && (
              <Pager
                page={vehData.page}
                totalPages={vehData.totalPages}
                total={vehData.total}
                onChange={setVehPage}
              />
            )}
          </CardContent>
        </Card>
      )}

      {tab === "airports" && (
        <Card>
          <CardHeader>
            <CardTitle>Airports, Terminals & Approved Pickup Zones</CardTitle>
            <CardDescription>
              PostGIS-backed pickup anchor coordinates for dispatch and matching.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3 lg:grid-cols-4">
              <Input
                className="h-9 text-xs"
                placeholder="IATA (BOM)"
                value={newZone.airportCode}
                onChange={(e) =>
                  setNewZone({ ...newZone, airportCode: e.target.value.toUpperCase() })
                }
              />
              <Input
                className="h-9 text-xs"
                placeholder="Terminal (T3)"
                value={newZone.terminalCode}
                onChange={(e) =>
                  setNewZone({ ...newZone, terminalCode: e.target.value.toUpperCase() })
                }
              />
              <Input
                className="h-9 text-xs"
                placeholder="Terminal Name"
                value={newZone.name}
                onChange={(e) => setNewZone({ ...newZone, name: e.target.value })}
              />
              <select
                className={selectCls}
                value={newZone.terminalType}
                onChange={(e) =>
                  setNewZone({
                    ...newZone,
                    terminalType: e.target.value as "DOMESTIC" | "INTERNATIONAL" | "MIXED",
                  })
                }
              >
                <option value="DOMESTIC">DOMESTIC</option>
                <option value="INTERNATIONAL">INTERNATIONAL</option>
                <option value="MIXED">MIXED</option>
              </select>
              <Input
                className="h-9 text-xs sm:col-span-2"
                placeholder="Approved Pickup Zone Label"
                value={newZone.pickupZoneLabel}
                onChange={(e) => setNewZone({ ...newZone, pickupZoneLabel: e.target.value })}
              />
              <Input
                className="h-9 text-xs"
                placeholder="Latitude"
                value={newZone.latitude}
                onChange={(e) => setNewZone({ ...newZone, latitude: e.target.value })}
              />
              <Input
                className="h-9 text-xs"
                placeholder="Longitude"
                value={newZone.longitude}
                onChange={(e) => setNewZone({ ...newZone, longitude: e.target.value })}
              />
              <Button
                size="sm"
                disabled={busyKey === "create-zone"}
                onClick={() =>
                  void mutate(
                    "create-zone",
                    "/admin/airports/zones",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        ...newZone,
                        latitude: Number(newZone.latitude),
                        longitude: Number(newZone.longitude),
                        isActive: true,
                      }),
                    },
                    `Added pickup zone ${newZone.airportCode} ${newZone.terminalCode}.`,
                  )
                }
              >
                Add Pickup Zone
              </Button>
            </div>

            <Input
              className="h-9 max-w-xs text-xs"
              placeholder="Search airport, terminal, pickup zone..."
              value={zoneSearch}
              onChange={(e) => {
                setZoneSearch(e.target.value);
                setZonePage(1);
              }}
            />

            {!zoneData ? (
              <p className="text-muted-foreground">Loading pickup zones...</p>
            ) : (
              <div className="space-y-2">
                {zoneData.items.map((z) => (
                  <div
                    key={z.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">
                          {z.airportCode} {z.terminalCode} — {z.name}
                        </span>
                        <Badge variant={z.isActive ? "default" : "secondary"}>
                          {z.isActive ? "ACTIVE" : "DISABLED"}
                        </Badge>
                        <Badge variant="outline">{z.terminalType}</Badge>
                      </div>
                      <p className="text-muted-foreground">
                        {z.pickupZoneLabel} • {z.latitude.toFixed(4)}, {z.longitude.toFixed(4)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyKey === `z:${z.id}`}
                      onClick={() =>
                        void mutate(
                          `z:${z.id}`,
                          `/admin/airports/zones/${z.id}`,
                          { method: "PATCH", body: JSON.stringify({ isActive: !z.isActive }) },
                          `Pickup zone ${z.airportCode} ${z.terminalCode} ${z.isActive ? "disabled" : "enabled"}.`,
                        )
                      }
                    >
                      {z.isActive ? "Disable" : "Enable"}
                    </Button>
                  </div>
                ))}
                <Pager
                  page={zoneData.page}
                  totalPages={zoneData.totalPages}
                  total={zoneData.total}
                  onChange={setZonePage}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {tab === "rides" && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Active Ride Groups & Operations Monitor</CardTitle>
                  <CardDescription>
                    General drop-off areas only. Passenger home addresses and phone numbers stay
                    masked.
                  </CardDescription>
                </div>
                <div className="flex gap-2 text-xs">
                  <Badge variant="outline">Active: {ridesSummary.activeRides}</Badge>
                  <Badge variant="outline">Online Drivers: {ridesSummary.onlineDrivers}</Badge>
                  <Badge variant="outline">On Trip: {ridesSummary.onTripDrivers}</Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={ridesActiveOnly ? "default" : "outline"}
                  onClick={() => {
                    setRidesActiveOnly(!ridesActiveOnly);
                    setRidesPage(1);
                  }}
                >
                  {ridesActiveOnly ? "Active Only" : "Showing All"}
                </Button>
                <select
                  className={selectCls}
                  value={ridesStatus}
                  onChange={(e) => {
                    setRidesStatus(e.target.value);
                    setRidesPage(1);
                  }}
                >
                  <option value="">All Statuses</option>
                  <option value="AWAITING_ACCEPTANCE">AWAITING_ACCEPTANCE</option>
                  <option value="AWAITING_PAYMENT">AWAITING_PAYMENT</option>
                  <option value="CONFIRMED">CONFIRMED</option>
                  <option value="DRIVER_ASSIGNED">DRIVER_ASSIGNED</option>
                  <option value="PICKUP">PICKUP</option>
                  <option value="IN_PROGRESS">IN_PROGRESS</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
                <select
                  className={selectCls}
                  value={ridesTerminal}
                  onChange={(e) => {
                    setRidesTerminal(e.target.value);
                    setRidesPage(1);
                    setDriverPage(1);
                  }}
                >
                  <option value="">All Terminals</option>
                  <option value="T1">T1</option>
                  <option value="T2">T2</option>
                </select>
                <Input
                  className="h-9 max-w-xs text-xs"
                  placeholder="Search booking, area, driver, plate..."
                  value={ridesSearch}
                  onChange={(e) => {
                    setRidesSearch(e.target.value);
                    setRidesPage(1);
                  }}
                />
              </div>

              {!ridesData ? (
                <p className="text-muted-foreground">Loading ride bookings...</p>
              ) : ridesData.items.length === 0 ? (
                <p className="text-muted-foreground">No ride bookings match these filters.</p>
              ) : (
                <div className="space-y-2">
                  {ridesData.items.map((r) => (
                    <div
                      key={r.bookingId}
                      className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">
                            {r.airportCode} {r.pickupTerminal} • {r.vehicleCategory}
                          </span>
                          <Badge variant="outline">{r.status}</Badge>
                          <span className="text-muted-foreground">
                            {r.passengerCount} pax ({r.totalSeatsUsed}/{r.maxSeats} seats)
                          </span>
                        </div>
                        <p className="text-muted-foreground">
                          Areas: {r.dropOffAreas.join(" → ") || "—"} • Fare:{" "}
                          {formatPaiseToInr(r.quotedGroupFarePaise)} • Driver:{" "}
                          {r.driverName ? `${r.driverName} (${r.vehiclePlateNumber ?? ""})` : "Unassigned"}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {r.status === "CONFIRMED" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey === `disp:${r.bookingId}`}
                            onClick={() =>
                              void mutate(
                                `disp:${r.bookingId}`,
                                `/admin/dispatch/${r.bookingId}`,
                                { method: "POST" },
                                `Triggered driver dispatch for ${r.bookingId.slice(-6)}.`,
                              )
                            }
                          >
                            Dispatch
                          </Button>
                        )}
                        {r.status !== "COMPLETED" && r.status !== "CANCELLED" && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyKey === `rem:${r.bookingId}`}
                              onClick={() =>
                                void mutate(
                                  `rem:${r.bookingId}`,
                                  `/admin/notifications/ride-reminders/${r.bookingId}`,
                                  { method: "POST" },
                                  `Sent pickup reminder for ${r.bookingId.slice(-6)}.`,
                                )
                              }
                            >
                              Remind
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={busyKey === `can:${r.bookingId}`}
                              onClick={() =>
                                void mutate(
                                  `can:${r.bookingId}`,
                                  `/admin/rides/${r.bookingId}/cancel`,
                                  {
                                    method: "POST",
                                    body: JSON.stringify({
                                      reason: "Cancelled by operations dashboard",
                                    }),
                                  },
                                  `Cancelled ride ${r.bookingId.slice(-6)} and initiated eligible refunds.`,
                                )
                              }
                            >
                              Cancel & Refund
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                  <Pager
                    page={ridesData.page}
                    totalPages={ridesData.totalPages}
                    total={ridesData.total}
                    onChange={setRidesPage}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Driver Fleet Availability</CardTitle>
            </CardHeader>
            <CardContent className="text-xs">
              {!driversData ? (
                <p className="text-muted-foreground">Loading drivers...</p>
              ) : (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {driversData.items.map((d) => (
                      <div key={d.driverProfileId} className="rounded-md border p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{d.fullName ?? "Driver"}</span>
                          <Badge
                            variant={d.availabilityStatus === "ONLINE" ? "default" : "secondary"}
                          >
                            {d.availabilityStatus}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">
                          {d.vehicleCategory} • {d.vehiclePlateNumber} • {d.preferredTerminal} •{" "}
                          {d.phoneMasked ?? "—"}
                        </p>
                      </div>
                    ))}
                  </div>
                  <Pager
                    page={driversData.page}
                    totalPages={driversData.totalPages}
                    total={driversData.total}
                    onChange={setDriverPage}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "pricing" && (
        <Card>
          <CardHeader>
            <CardTitle>Configurable Pricing & Commission Rules</CardTitle>
            <CardDescription>
              All amounts are stored in integer paise. Updates immediately apply to new shared ride
              quotes (existing locked quotes remain protected).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <Input
              className="h-9 max-w-md text-xs"
              placeholder="Audit reason for pricing change..."
              value={pricingReason}
              onChange={(e) => setPricingReason(e.target.value)}
            />
            <div className="grid gap-4 lg:grid-cols-3">
              {pricingRules.map((rule) => {
                const draft = pricingDrafts[rule.vehicleCategory] ?? rule;
                const updateField = (key: keyof AdminPricingRuleDto, val: number) =>
                  setPricingDrafts((prev) => ({
                    ...prev,
                    [rule.vehicleCategory]: { ...draft, [key]: val },
                  }));
                return (
                  <div key={rule.vehicleCategory} className="space-y-2 rounded-lg border p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold">{rule.vehicleCategory}</span>
                      <Badge variant="outline">{rule.source.toUpperCase()}</Badge>
                    </div>
                    <label className="block">
                      Base Fare (paise): {formatPaiseToInr(draft.baseFarePaise)}
                      <Input
                        type="number"
                        className="mt-1 h-8 text-xs"
                        value={draft.baseFarePaise}
                        onChange={(e) => updateField("baseFarePaise", Number(e.target.value))}
                      />
                    </label>
                    <label className="block">
                      Per km (paise): {formatPaiseToInr(draft.perKmPaise)}
                      <Input
                        type="number"
                        className="mt-1 h-8 text-xs"
                        value={draft.perKmPaise}
                        onChange={(e) => updateField("perKmPaise", Number(e.target.value))}
                      />
                    </label>
                    <label className="block">
                      Per min (paise): {formatPaiseToInr(draft.perMinutePaise)}
                      <Input
                        type="number"
                        className="mt-1 h-8 text-xs"
                        value={draft.perMinutePaise}
                        onChange={(e) => updateField("perMinutePaise", Number(e.target.value))}
                      />
                    </label>
                    <label className="block">
                      Pickup Charge (paise): {formatPaiseToInr(draft.airportPickupChargePaise)}
                      <Input
                        type="number"
                        className="mt-1 h-8 text-xs"
                        value={draft.airportPickupChargePaise}
                        onChange={(e) =>
                          updateField("airportPickupChargePaise", Number(e.target.value))
                        }
                      />
                    </label>
                    <label className="block">
                      Toll Estimate (paise): {formatPaiseToInr(draft.tollEstimatePaise)}
                      <Input
                        type="number"
                        className="mt-1 h-8 text-xs"
                        value={draft.tollEstimatePaise}
                        onChange={(e) => updateField("tollEstimatePaise", Number(e.target.value))}
                      />
                    </label>
                    <label className="block">
                      Commission (bps): {(draft.platformCommissionBps / 100).toFixed(2)}%
                      <Input
                        type="number"
                        min={0}
                        max={5000}
                        className="mt-1 h-8 text-xs"
                        value={draft.platformCommissionBps}
                        onChange={(e) =>
                          updateField("platformCommissionBps", Number(e.target.value))
                        }
                      />
                    </label>
                    <label className="block">
                      Min Savings (bps): {(draft.minSavingsBps / 100).toFixed(2)}%
                      <Input
                        type="number"
                        min={0}
                        max={5000}
                        className="mt-1 h-8 text-xs"
                        value={draft.minSavingsBps}
                        onChange={(e) => updateField("minSavingsBps", Number(e.target.value))}
                      />
                    </label>
                    <label className="block">
                      Reservation TTL (min)
                      <Input
                        type="number"
                        min={2}
                        max={60}
                        className="mt-1 h-8 text-xs"
                        value={draft.reservationTtlMinutes}
                        onChange={(e) =>
                          updateField("reservationTtlMinutes", Number(e.target.value))
                        }
                      />
                    </label>
                    <Button
                      size="sm"
                      className="w-full"
                      disabled={busyKey === `pr:${rule.vehicleCategory}`}
                      onClick={() =>
                        void mutate(
                          `pr:${rule.vehicleCategory}`,
                          `/admin/pricing-rules/${rule.vehicleCategory}`,
                          {
                            method: "PATCH",
                            body: JSON.stringify({
                              baseFarePaise: draft.baseFarePaise,
                              perKmPaise: draft.perKmPaise,
                              perMinutePaise: draft.perMinutePaise,
                              airportPickupChargePaise: draft.airportPickupChargePaise,
                              tollEstimatePaise: draft.tollEstimatePaise,
                              platformCommissionBps: draft.platformCommissionBps,
                              minSavingsBps: draft.minSavingsBps,
                              reservationTtlMinutes: draft.reservationTtlMinutes,
                              reason: pricingReason || "Pricing update",
                            }),
                          },
                          `Saved ${rule.vehicleCategory} pricing rule.`,
                        )
                      }
                    >
                      Save {rule.vehicleCategory}
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "payments" && (
        <div className="space-y-4">
          <AdminReconciliationPanel />
          <Card>
            <CardHeader>
              <CardTitle>Payment Disputes & Chargebacks</CardTitle>
              <CardDescription>
                Open, review, reject, or resolve payment disputes with verified server-side refunds.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <Input
                  className="h-9 max-w-[200px] text-xs"
                  placeholder="Payment ID"
                  value={newDispute.paymentId}
                  onChange={(e) => setNewDispute({ ...newDispute, paymentId: e.target.value })}
                />
                <Input
                  className="h-9 max-w-sm flex-1 text-xs"
                  placeholder="Dispute reason..."
                  value={newDispute.reason}
                  onChange={(e) => setNewDispute({ ...newDispute, reason: e.target.value })}
                />
                <Button
                  size="sm"
                  disabled={busyKey === "open-dispute"}
                  onClick={() =>
                    void mutate(
                      "open-dispute",
                      "/admin/disputes",
                      { method: "POST", body: JSON.stringify(newDispute) },
                      "Opened payment dispute.",
                    ).then(() => setNewDispute({ paymentId: "", reason: "" }))
                  }
                >
                  Open Dispute
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  className={selectCls}
                  value={disputeStatus}
                  onChange={(e) => {
                    setDisputeStatus(e.target.value);
                    setDisputePage(1);
                  }}
                >
                  <option value="">All Statuses</option>
                  <option value="OPEN">OPEN</option>
                  <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                  <option value="RESOLVED_REFUNDED">RESOLVED_REFUNDED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
                <Input
                  className="h-9 max-w-xs text-xs"
                  placeholder="Search order, payment, reason..."
                  value={disputeSearch}
                  onChange={(e) => {
                    setDisputeSearch(e.target.value);
                    setDisputePage(1);
                  }}
                />
              </div>

              {!disputeData ? (
                <p className="text-muted-foreground">Loading disputes...</p>
              ) : disputeData.items.length === 0 ? (
                <p className="text-muted-foreground">No payment disputes recorded.</p>
              ) : (
                <div className="space-y-2">
                  {disputeData.items.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{d.razorpayOrderId}</span>
                          <Badge variant="outline">{d.status}</Badge>
                          <span>{formatPaiseToInr(d.amountPaise)}</span>
                        </div>
                        <p className="text-muted-foreground">{d.reason}</p>
                        {d.resolutionNotes && (
                          <p className="text-sky-900">Resolution: {d.resolutionNotes}</p>
                        )}
                      </div>
                      {(d.status === "OPEN" || d.status === "UNDER_REVIEW") && (
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void mutate(
                                `d:${d.id}`,
                                `/admin/disputes/${d.id}`,
                                {
                                  method: "PATCH",
                                  body: JSON.stringify({
                                    status: "UNDER_REVIEW",
                                    resolutionNotes: "Under administrator investigation.",
                                  }),
                                },
                                "Marked dispute under review.",
                              )
                            }
                          >
                            Review
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void mutate(
                                `d:${d.id}`,
                                `/admin/disputes/${d.id}`,
                                {
                                  method: "PATCH",
                                  body: JSON.stringify({
                                    status: "RESOLVED_REFUNDED",
                                    resolutionNotes: "Resolved with full refund.",
                                    issueRefundAmountPaise: Math.max(
                                      1,
                                      d.amountPaise - d.refundedAmountPaise,
                                    ),
                                  }),
                                },
                                "Resolved dispute with refund.",
                              )
                            }
                          >
                            Resolve & Refund
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() =>
                              void mutate(
                                `d:${d.id}`,
                                `/admin/disputes/${d.id}`,
                                {
                                  method: "PATCH",
                                  body: JSON.stringify({
                                    status: "REJECTED",
                                    resolutionNotes: "Dispute rejected after verification.",
                                  }),
                                },
                                "Rejected dispute.",
                              )
                            }
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                  <Pager
                    page={disputeData.page}
                    totalPages={disputeData.totalPages}
                    total={disputeData.total}
                    onChange={setDisputePage}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "incidents" && (
        <Card>
          <CardHeader>
            <CardTitle>Passenger Complaints & Safety Incident Reports</CardTitle>
            <CardDescription>
              Combined feed of live SOS alerts and participant safety/complaint feedback.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <select
                className={selectCls}
                value={incType}
                onChange={(e) => {
                  setIncType(e.target.value as "all" | "sos" | "complaints");
                  setIncPage(1);
                }}
              >
                <option value="all">All Reports</option>
                <option value="sos">SOS Alerts</option>
                <option value="complaints">Complaints</option>
              </select>
              <select
                className={selectCls}
                value={incCategory}
                onChange={(e) => {
                  setIncCategory(e.target.value);
                  setIncPage(1);
                }}
              >
                <option value="">All Categories</option>
                <option value="UNSAFE_DRIVING">UNSAFE_DRIVING</option>
                <option value="HARASSMENT">HARASSMENT</option>
                <option value="ROUTE_DEVIATION">ROUTE_DEVIATION</option>
                <option value="OVERCHARGING">OVERCHARGING</option>
                <option value="VEHICLE_CONDITION">VEHICLE_CONDITION</option>
                <option value="OTHER">OTHER</option>
              </select>
              <Input
                className="h-9 max-w-xs text-xs"
                placeholder="Search summary, booking ID..."
                value={incSearch}
                onChange={(e) => {
                  setIncSearch(e.target.value);
                  setIncPage(1);
                }}
              />
            </div>

            {!incData ? (
              <p className="text-muted-foreground">Loading safety reports...</p>
            ) : incData.items.length === 0 ? (
              <p className="text-muted-foreground">No incidents or complaints found.</p>
            ) : (
              <div className="space-y-2">
                {incData.items.map((item) => (
                  <div
                    key={`${item.kind}:${item.id}`}
                    className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={item.kind === "SOS" ? "danger" : "secondary"}>
                          {item.kind}
                        </Badge>
                        <Badge variant="outline">{item.status}</Badge>
                        <span className="font-medium">{item.safetyCategory}</span>
                        {item.rating !== null && <span>Rating: {item.rating}/5</span>}
                      </div>
                      <p className="mt-1 text-muted-foreground">{item.summary}</p>
                      <p className="text-muted-foreground">
                        Booking: {item.rideBookingId ?? "—"} • {item.createdAt.slice(0, 19).replace("T", " ")}
                      </p>
                    </div>
                    {item.kind === "SOS" && item.status !== "RESOLVED" && (
                      <div className="flex gap-1.5">
                        {item.status === "OPEN" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void mutate(
                                `sos:${item.id}`,
                                `/admin/safety/sos/${item.id}`,
                                { method: "PATCH", body: JSON.stringify({ status: "ACKNOWLEDGED" }) },
                                "SOS alert acknowledged.",
                              )
                            }
                          >
                            Acknowledge
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() =>
                            void mutate(
                              `sos:${item.id}`,
                              `/admin/safety/sos/${item.id}`,
                              { method: "PATCH", body: JSON.stringify({ status: "RESOLVED" }) },
                              "SOS alert marked resolved.",
                            )
                          }
                        >
                          Resolve
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                <Pager
                  page={incData.page}
                  totalPages={incData.totalPages}
                  total={incData.total}
                  onChange={setIncPage}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {tab === "incidents" && (
        <AdminAeroShieldPanel />
      )}

      {tab === "audit" && (
        <Card>
          <CardHeader>
            <CardTitle>Administrator Audit Logs</CardTitle>
            <CardDescription>
              Immutable record of sensitive approvals, suspensions, vehicle updates, pricing
              changes, cancellations, refunds, disputes, and SOS resolutions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <Input
                className="h-9 max-w-[190px] text-xs"
                placeholder="Action (e.g. USER_SUSPENDED)"
                value={auditAction}
                onChange={(e) => {
                  setAuditAction(e.target.value.toUpperCase());
                  setAuditPage(1);
                }}
              />
              <Input
                className="h-9 max-w-[180px] text-xs"
                placeholder="Entity (e.g. User)"
                value={auditEntity}
                onChange={(e) => {
                  setAuditEntity(e.target.value);
                  setAuditPage(1);
                }}
              />
              <Input
                className="h-9 max-w-xs text-xs"
                placeholder="Search admin, reason, entity ID..."
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
              />
            </div>

            {!auditData ? (
              <p className="text-muted-foreground">Loading audit logs...</p>
            ) : auditData.items.length === 0 ? (
              <p className="text-muted-foreground">No audit log entries match.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5">Timestamp</th>
                      <th className="px-3 py-2.5">Admin</th>
                      <th className="px-3 py-2.5">Action</th>
                      <th className="px-3 py-2.5">Target</th>
                      <th className="px-3 py-2.5">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {auditData.items.map((l) => (
                      <tr key={l.id} className="border-t">
                        <td className="p-2 whitespace-nowrap">
                          {l.createdAt.slice(0, 19).replace("T", " ")}
                        </td>
                        <td className="p-2">{l.adminEmail ?? l.adminUserId.slice(-6)}</td>
                        <td className="p-2">
                          <Badge variant="outline">{l.action}</Badge>
                        </td>
                        <td className="p-2">
                          {l.entityType} ({l.entityId.slice(-8)})
                        </td>
                        <td className="p-2 text-muted-foreground">{l.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {auditData && (
              <Pager
                page={auditData.page}
                totalPages={auditData.totalPages}
                total={auditData.total}
                onChange={setAuditPage}
              />
            )}
          </CardContent>
        </Card>
      )}
        </div>
      </div>
    </div>
  );
}

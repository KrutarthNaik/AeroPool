import type { DriverDashboardDto, DriverDispatchConsoleDto } from "@aeropool/shared";
import { CarFront, ShieldCheck } from "lucide-react";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { DriverConsolePanel } from "@/components/dashboards/driver-console-panel";
import { DriverVerificationForm } from "@/components/dashboards/driver-verification-form";
import {
  PageHeroHeader,
  StateBanner,
  VehicleIllustration,
} from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function DriverDashboardPage() {
  const { user, token } = await requireServerRole("DRIVER");
  const [data, consoleData] = await Promise.all([
    fetchProtectedJson<DriverDashboardDto>("/driver/dashboard", token),
    fetchProtectedJson<DriverDispatchConsoleDto>("/driver/console", token),
  ]);

  const docsSlot = data ? (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-[#0F172A]">
              <ShieldCheck className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
              Document Verification
            </CardTitle>
            <VerificationBadge status={data.verification.status} />
          </div>
          <CardDescription>
            BOM terminal dispatch requires VERIFIED driver compliance documents.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 pt-4 text-sm">
          <div className="grid gap-2 rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs sm:grid-cols-2">
            <div>
              <p className="text-[#64748B]">License Number</p>
              <p className="font-semibold tabular-nums text-[#0F172A]">
                {data.verification.licenseNumber}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">RC Number</p>
              <p className="font-semibold tabular-nums text-[#0F172A]">
                {data.verification.rcNumber}
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-[#64748B]">Dispatch Eligibility</p>
              <p
                className={
                  data.dispatchEnabled
                    ? "font-semibold text-[#15803D]"
                    : "font-semibold text-[#B45309]"
                }
              >
                {data.dispatchEnabled
                  ? "Eligible for BOM shared ride offers"
                  : "Locked until documents are VERIFIED"}
              </p>
            </div>
          </div>

          {data.verification.status === "REJECTED" && data.verification.rejectionReason && (
            <StateBanner
              kind="error"
              title="Verification Rejected"
              message={data.verification.rejectionReason}
            />
          )}

          <DriverVerificationForm
            currentStatus={data.verification.status}
            initialLicenseNumber={data.verification.licenseNumber}
            initialLicenseExpiryDate={data.verification.licenseExpiryDate}
            initialRcNumber={data.verification.rcNumber}
            initialCommercialPermitRef={data.verification.commercialPermitRef}
          />
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader className="border-b border-slate-100 bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-[#0F172A]">
              <CarFront className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
              Vehicle & Capacity
            </CardTitle>
            <Badge variant="outline">Hub: {data.activeAirport}</Badge>
          </div>
          <CardDescription>
            Commercial vehicle specs used for automated ride matching.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 pt-4 text-xs">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3.5">
            <div className="space-y-1">
              <p className="font-display text-base font-bold text-[#0F172A]">
                {data.profile.vehicleMakeModel}
              </p>
              <p className="font-mono text-xs font-semibold text-[#0F766E]">
                {data.profile.vehiclePlateNumber}
              </p>
            </div>
            <VehicleIllustration
              category={
                data.profile.seatCapacity >= 6
                  ? "XL_VAN"
                  : data.profile.seatCapacity >= 5
                    ? "SUV"
                    : "SEDAN"
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-[#64748B]">Passenger Seats</p>
              <p className="mt-0.5 font-display text-xl font-bold tabular-nums text-[#0F172A]">
                {data.profile.seatCapacity}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-[#64748B]">Luggage Units</p>
              <p className="mt-0.5 font-display text-xl font-bold tabular-nums text-[#0F172A]">
                {data.profile.luggageCapacity}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  ) : null;

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
      <PageHeroHeader
        eyebrow="Driver · BOM"
        title={`Welcome, ${user.fullName ?? "Driver"}`}
        subtitle={`${user.email ?? user.phone ?? user.id}`}
        badges={
          data ? (
            <Badge variant={data.dispatchEnabled ? "emerald" : "warning"}>
              {data.dispatchEnabled ? "Dispatch Eligible" : "Compliance Pending"}
            </Badge>
          ) : undefined
        }
      />

      {!data || !consoleData ? (
        <StateBanner
          kind="error"
          title="Driver Console Unavailable"
          message="Unable to load driver console data from the API. Ensure the backend server is running and refresh."
        />
      ) : (
        <DriverConsolePanel
          initialConsole={consoleData}
          initialVehicleMakeModel={data.profile.vehicleMakeModel}
          docsSlot={docsSlot}
        />
      )}
    </main>
  );
}

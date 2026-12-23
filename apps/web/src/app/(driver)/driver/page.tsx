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

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <PageHeroHeader
        eyebrow="Partner Driver Portal"
        title={`Welcome, ${user.fullName ?? "Driver"}`}
        subtitle={`${user.email ?? user.phone ?? user.id} • Mumbai Airport (BOM) partner operator console`}
        badges={
          <>
            <Badge variant="sky">DRIVER</Badge>
            {data && (
              <Badge variant={data.dispatchEnabled ? "emerald" : "warning"}>
                {data.dispatchEnabled ? "Dispatch Eligible" : "Compliance Pending"}
              </Badge>
            )}
            {user.isMockIdentity && <Badge variant="secondary">MOCK IDENTITY</Badge>}
          </>
        }
      />

      {!data ? (
        <StateBanner
          kind="error"
          title="Driver Profile Unavailable"
          message="Unable to load driver console data from the API. Ensure the backend server is running and refresh."
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <Card className="overflow-hidden border-slate-200/90 shadow-aero">
            <CardHeader className="border-b border-slate-100 bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-[#0B1426]">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1426] text-[#38BDF8]">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  </span>
                  Document Verification
                </CardTitle>
                <VerificationBadge status={data.verification.status} />
              </div>
              <CardDescription>
                BOM terminal dispatch requires VERIFIED driver compliance documents.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-5 text-sm">
              <div className="grid gap-2 rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="text-slate-500">License Number</p>
                  <p className="font-semibold tabular-nums text-[#0B1426]">
                    {data.verification.licenseNumber}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">RC Number</p>
                  <p className="font-semibold tabular-nums text-[#0B1426]">
                    {data.verification.rcNumber}
                  </p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-slate-500">Dispatch Eligibility</p>
                  <p
                    className={
                      data.dispatchEnabled
                        ? "font-semibold text-[#15803D]"
                        : "font-semibold text-amber-700"
                    }
                  >
                    {data.dispatchEnabled
                      ? "Eligible for BOM shared ride offers"
                      : "Locked until documents are VERIFIED"}
                  </p>
                </div>
              </div>

              {data.verification.status === "REJECTED" &&
                data.verification.rejectionReason && (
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

          <Card className="overflow-hidden border-slate-200/90 shadow-aero">
            <CardHeader className="border-b border-slate-100 bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-[#0B1426]">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1426] text-[#38BDF8]">
                    <CarFront className="h-4 w-4" aria-hidden="true" />
                  </span>
                  Vehicle & Capacity
                </CardTitle>
                <Badge variant="sky">Hub: {data.activeAirport}</Badge>
              </div>
              <CardDescription>
                Verified commercial vehicle specifications used for passenger matching.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-5 text-xs">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3.5">
                <div className="space-y-1">
                  <p className="font-display text-base font-bold text-[#0B1426]">
                    {data.profile.vehicleMakeModel}
                  </p>
                  <p className="font-mono text-xs font-semibold text-[#00897B]">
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
                  <p className="text-slate-500">Passenger Seats</p>
                  <p className="mt-0.5 font-display text-xl font-bold tabular-nums text-[#0B1426]">
                    {data.profile.seatCapacity}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-slate-500">Luggage Units</p>
                  <p className="mt-0.5 font-display text-xl font-bold tabular-nums text-[#0B1426]">
                    {data.profile.luggageCapacity}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {consoleData && (
            <div className="md:col-span-2">
              <DriverConsolePanel
                initialConsole={consoleData}
                initialVehicleMakeModel={data.profile.vehicleMakeModel}
              />
            </div>
          )}
        </div>
      )}
    </main>
  );
}

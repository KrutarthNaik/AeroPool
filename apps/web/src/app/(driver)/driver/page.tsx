import type { DriverDashboardDto, DriverDispatchConsoleDto } from "@aeropool/shared";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { DriverConsolePanel } from "@/components/dashboards/driver-console-panel";
import { DriverVerificationForm } from "@/components/dashboards/driver-verification-form";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export default async function DriverDashboardPage() {
  const { user, token } = await requireServerRole("DRIVER");
  const [data, consoleData] = await Promise.all([
    fetchProtectedJson<DriverDashboardDto>("/driver/dashboard", token),
    fetchProtectedJson<DriverDispatchConsoleDto>("/driver/console", token),
  ]);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Driver Console</h1>
          <p className="text-sm text-muted-foreground">
            {user.fullName ?? "Driver"} • {user.email ?? user.phone ?? user.id}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">DRIVER</Badge>
          {user.isMockIdentity && <Badge variant="secondary">MOCK IDENTITY</Badge>}
        </div>
      </div>

      {!data ? (
        <Card>
          <CardHeader>
            <CardTitle>Driver Profile Unavailable</CardTitle>
            <CardDescription>
              Unable to load driver console data from the API.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Document Verification</CardTitle>
                <VerificationBadge status={data.verification.status} />
              </div>
              <CardDescription>
                BOM terminal dispatch requires VERIFIED driver compliance documents.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>License: {data.verification.licenseNumber}</p>
                <p>RC Number: {data.verification.rcNumber}</p>
                <p>
                  Dispatch Eligibility:{" "}
                  <strong className="text-foreground">
                    {data.dispatchEnabled ? "Eligible" : "Locked until VERIFIED"}
                  </strong>
                </p>
              </div>

              {data.verification.status === "REJECTED" &&
                data.verification.rejectionReason && (
                  <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800">
                    Rejection Reason: {data.verification.rejectionReason}
                  </div>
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

          <Card>
            <CardHeader>
              <CardTitle>Vehicle & Capacity</CardTitle>
              <CardDescription>Operating Hub: {data.activeAirport}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>
                Vehicle:{" "}
                <strong className="text-foreground">{data.profile.vehicleMakeModel}</strong>
              </p>
              <p>
                Plate:{" "}
                <strong className="text-foreground">{data.profile.vehiclePlateNumber}</strong>
              </p>
              <p>
                Seats: <strong className="text-foreground">{data.profile.seatCapacity}</strong> •
                Luggage:{" "}
                <strong className="text-foreground">{data.profile.luggageCapacity}</strong>
              </p>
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

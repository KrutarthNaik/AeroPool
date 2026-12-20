import type {
  MatchGroupDto,
  PassengerDashboardDto,
  PassengerTripDto,
  RideBookingDto,
} from "@aeropool/shared";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { PassengerTripsManager } from "@/components/dashboards/passenger-trips-manager";
import { PassengerVerificationForm } from "@/components/dashboards/passenger-verification-form";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export default async function PassengerDashboardPage() {
  const { user, token } = await requireServerRole("PASSENGER");
  const [data, tripsRes, matchesRes, bookingsRes] = await Promise.all([
    fetchProtectedJson<PassengerDashboardDto>("/passenger/dashboard", token),
    fetchProtectedJson<{ success: true; trips: PassengerTripDto[] }>(
      "/passenger/trips",
      token,
    ),
    fetchProtectedJson<{ success: true; matchGroups: MatchGroupDto[] }>(
      "/passenger/matches",
      token,
    ),
    fetchProtectedJson<{ success: true; bookings: RideBookingDto[] }>(
      "/passenger/bookings",
      token,
    ),
  ]);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Passenger Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            {user.fullName ?? "Passenger"} • {user.email ?? user.phone ?? user.id}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">PASSENGER</Badge>
          {user.isMockIdentity && <Badge variant="secondary">MOCK IDENTITY</Badge>}
        </div>
      </div>

      {!data ? (
        <Card>
          <CardHeader>
            <CardTitle>Profile Unavailable</CardTitle>
            <CardDescription>
              Unable to load passenger dashboard data from the API.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Identity Verification</CardTitle>
                <VerificationBadge status={data.verification.status} />
              </div>
              <CardDescription>
                Ride matching & booking at BOM require a VERIFIED identity.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>Document Type: {data.verification.documentType ?? "N/A"}</p>
                <p>Reference: {data.verification.documentReference ?? "N/A"}</p>
                <p>
                  Booking Eligibility:{" "}
                  <strong className="text-foreground">
                    {data.bookingEnabled ? "Eligible" : "Locked until VERIFIED"}
                  </strong>
                </p>
              </div>

              {data.verification.status === "REJECTED" &&
                data.verification.rejectionReason && (
                  <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800">
                    Rejection Reason: {data.verification.rejectionReason}
                  </div>
                )}

              <PassengerVerificationForm
                currentStatus={data.verification.status}
                initialDocumentType={data.verification.documentType}
                initialDocumentReference={data.verification.documentReference}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>BOM Airport Preferences</CardTitle>
              <CardDescription>
                Chhatrapati Shivaji Maharaj International Airport ({data.activeAirport})
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>
                Preferred Terminal:{" "}
                <strong className="text-foreground">
                  {data.profile.preferredTerminal ?? "Not set"}
                </strong>
              </p>
              <p>
                Emergency Contact:{" "}
                <strong className="text-foreground">
                  {data.profile.emergencyContactName ?? "Not set"}{" "}
                  {data.profile.emergencyContactPhone
                    ? `(${data.profile.emergencyContactPhone})`
                    : ""}
                </strong>
              </p>
              <div className="mt-4 rounded-md bg-secondary p-3">
                Account Identity Verification is separate from optional boarding-pass
                proof of flight travel on each trip request below.
              </div>
            </CardContent>
          </Card>

          <div className="md:col-span-2">
            <PassengerTripsManager
              initialTrips={tripsRes?.trips ?? []}
              defaultTerminal={data.profile.preferredTerminal === "T1" ? "T1" : "T2"}
              verificationStatus={data.verification.status}
              initialMatchGroups={matchesRes?.matchGroups ?? []}
              initialBookings={bookingsRes?.bookings ?? []}
            />
          </div>
        </div>
      )}
    </main>
  );
}

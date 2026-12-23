import type {
  MatchGroupDto,
  PassengerDashboardDto,
  PassengerTripDto,
  RideBookingDto,
} from "@aeropool/shared";
import { CalendarCheck, PlaneLanding, ShieldCheck, Users } from "lucide-react";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { PassengerTripsManager } from "@/components/dashboards/passenger-trips-manager";
import { PassengerVerificationForm } from "@/components/dashboards/passenger-verification-form";
import { MetricTile, PageHeroHeader, StateBanner } from "@/components/ui/aero-primitives";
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
    fetchProtectedJson<{ success: true; trips: PassengerTripDto[] }>("/passenger/trips", token),
    fetchProtectedJson<{ success: true; matchGroups: MatchGroupDto[] }>(
      "/passenger/matches",
      token,
    ),
    fetchProtectedJson<{ success: true; bookings: RideBookingDto[] }>(
      "/passenger/bookings",
      token,
    ),
  ]);

  const trips = tripsRes?.trips ?? [];
  const matches = matchesRes?.matchGroups ?? [];
  const bookings = bookingsRes?.bookings ?? [];

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <PageHeroHeader
        eyebrow="Passenger Portal • BOM"
        title={`Welcome, ${user.fullName ?? "Passenger"}`}
        subtitle={user.email ?? user.phone ?? user.id}
        badges={
          <>
            <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              PASSENGER
            </span>
            {user.isMockIdentity && <Badge variant="warning">MOCK IDENTITY</Badge>}
            {data && <VerificationBadge status={data.verification.status} />}
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MetricTile
            tone="navy"
            label="Airport Trips"
            value={trips.length}
            sublabel={`Default: BOM ${data?.profile.preferredTerminal ?? "T2"}`}
            icon={<PlaneLanding className="h-4 w-4 text-[#38BDF8]" />}
            className="border-white/10 bg-white/5"
          />
          <MetricTile
            tone="navy"
            label="Match Groups"
            value={matches.length}
            sublabel="Flight-aware pooling"
            icon={<Users className="h-4 w-4 text-[#0D9488]" />}
            className="border-white/10 bg-white/5"
          />
          <MetricTile
            tone="navy"
            label="Shared Bookings"
            value={bookings.length}
            sublabel="Locked integer-paise quotes"
            icon={<CalendarCheck className="h-4 w-4 text-[#38BDF8]" />}
            className="border-white/10 bg-white/5"
          />
          <MetricTile
            tone="navy"
            label="Booking Access"
            value={data?.bookingEnabled ? "Eligible" : "Locked"}
            sublabel={data?.bookingEnabled ? "Identity verified" : "Pending KYC review"}
            icon={<ShieldCheck className="h-4 w-4 text-[#0D9488]" />}
            className="border-white/10 bg-white/5"
          />
        </div>
      </PageHeroHeader>

      {!data ? (
        <StateBanner
          kind="error"
          title="Profile Unavailable"
          message="Unable to load passenger dashboard data from the API. Ensure the backend server is running."
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Identity Verification</CardTitle>
                <VerificationBadge status={data.verification.status} />
              </div>
              <CardDescription>
                Shared ride matching and booking at BOM require a VERIFIED passenger identity.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid gap-1.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                <p>
                  Document Type:{" "}
                  <strong className="text-[#0B192C]">
                    {data.verification.documentType ?? "N/A"}
                  </strong>
                </p>
                <p>
                  Reference:{" "}
                  <strong className="text-[#0B192C]">
                    {data.verification.documentReference ?? "N/A"}
                  </strong>
                </p>
                <p>
                  Booking Eligibility:{" "}
                  <strong className="text-[#0B192C]">
                    {data.bookingEnabled ? "Eligible" : "Locked until VERIFIED"}
                  </strong>
                </p>
              </div>

              {data.verification.status === "REJECTED" && data.verification.rejectionReason && (
                <StateBanner
                  kind="error"
                  title="Rejection Reason"
                  message={data.verification.rejectionReason}
                />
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
            <CardContent className="space-y-3 text-xs text-slate-600">
              <div className="grid gap-2 rounded-xl bg-slate-50 p-3">
                <p>
                  Preferred Terminal:{" "}
                  <strong className="text-[#0B192C]">
                    {data.profile.preferredTerminal ?? "Not set"}
                  </strong>
                </p>
                <p>
                  Emergency Contact:{" "}
                  <strong className="text-[#0B192C]">
                    {data.profile.emergencyContactName ?? "Not set"}{" "}
                    {data.profile.emergencyContactPhone
                      ? `(${data.profile.emergencyContactPhone})`
                      : ""}
                  </strong>
                </p>
              </div>
              <StateBanner
                kind="empty"
                title="Privacy & Flight Verification"
                message="Account Identity Verification is separate from optional boarding-pass proof of flight travel. Your exact home address is never shown to co-passengers."
              />
            </CardContent>
          </Card>

          <div className="md:col-span-2">
            <PassengerTripsManager
              initialTrips={trips}
              defaultTerminal={data.profile.preferredTerminal === "T1" ? "T1" : "T2"}
              verificationStatus={data.verification.status}
              initialMatchGroups={matches}
              initialBookings={bookings}
            />
          </div>
        </div>
      )}
    </main>
  );
}

import type {
  MatchGroupDto,
  PassengerDashboardDto,
  PassengerTripDto,
  RideBookingDto,
} from "@aeropool/shared";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { AeroShieldSettingsPanel } from "@/components/dashboards/aeroshield-settings-panel";
import { PassengerTripsManager } from "@/components/dashboards/passenger-trips-manager";
import { PassengerVerificationForm } from "@/components/dashboards/passenger-verification-form";
import { PageHeroHeader, StateBanner } from "@/components/ui/aero-primitives";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function PassengerDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    terminal?: string;
    destination?: string;
    flight?: string;
    seats?: string;
  }>;
}) {
  const [{ user, token }, params] = await Promise.all([
    requireServerRole("PASSENGER"),
    searchParams,
  ]);
  const terminalParam: "T1" | "T2" | undefined =
    params.terminal === "T1"
      ? "T1"
      : params.terminal === "T2"
        ? "T2"
        : undefined;
  const initialSearch: {
    terminal?: "T1" | "T2";
    destination?: string;
    flight?: string;
    seats?: string;
  } = {
    terminal: terminalParam,
    destination: params.destination?.trim().slice(0, 140) || undefined,
    flight: params.flight?.trim().toUpperCase().slice(0, 12) || undefined,
    seats: params.seats && /^[1-4]$/.test(params.seats) ? params.seats : undefined,
  };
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
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
      <PageHeroHeader
        eyebrow="Passenger · BOM"
        title={`Welcome, ${user.fullName ?? "Passenger"}`}
        subtitle={user.email ?? user.phone ?? user.id}
        badges={data ? <VerificationBadge status={data.verification.status} /> : undefined}
      />

      {!data ? (
        <StateBanner
          kind="error"
          title="Profile Unavailable"
          message="Unable to load passenger dashboard data from the API. Ensure the backend server is running."
        />
      ) : (
        <PassengerTripsManager
          initialTrips={trips}
          defaultTerminal={data.profile.preferredTerminal === "T1" ? "T1" : "T2"}
          verificationStatus={data.verification.status}
          initialMatchGroups={matches}
          initialBookings={bookings}
          initialSearch={initialSearch}
          safetySlot={<AeroShieldSettingsPanel />}
          profileSlot={
            <div className="grid gap-5 md:grid-cols-2">
              <Card id="verification" className="scroll-mt-32">
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle>Identity Verification</CardTitle>
                    <VerificationBadge status={data.verification.status} />
                  </div>
                  <CardDescription>
                    Shared ride matching at BOM requires a VERIFIED passenger identity.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="grid gap-1.5 rounded-xl bg-slate-50 p-3 text-xs text-[#475569]">
                    <p>
                      Document Type:{" "}
                      <strong className="text-[#0F172A]">
                        {data.verification.documentType ?? "N/A"}
                      </strong>
                    </p>
                    <p>
                      Reference:{" "}
                      <strong className="text-[#0F172A]">
                        {data.verification.documentReference ?? "N/A"}
                      </strong>
                    </p>
                    <p>
                      Booking Eligibility:{" "}
                      <strong className="text-[#0F172A]">
                        {data.bookingEnabled ? "Eligible" : "Locked until VERIFIED"}
                      </strong>
                    </p>
                  </div>

                  {data.verification.status === "REJECTED" &&
                    data.verification.rejectionReason && (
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
                  <CardTitle>Airport Preferences & Privacy</CardTitle>
                  <CardDescription>
                    Chhatrapati Shivaji Maharaj International Airport ({data.activeAirport})
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs text-[#475569]">
                  <div className="grid gap-2 rounded-xl bg-slate-50 p-3">
                    <p>
                      Preferred Terminal:{" "}
                      <strong className="text-[#0F172A]">
                        {data.profile.preferredTerminal ?? "Not set"}
                      </strong>
                    </p>
                    <p>
                      Emergency Contact:{" "}
                      <strong className="text-[#0F172A]">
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
                    message="Account identity verification is separate from optional boarding-pass proof of travel. Your exact home address and phone number are never shown to co-passengers."
                  />
                </CardContent>
              </Card>
            </div>
          }
        />
      )}
    </main>
  );
}

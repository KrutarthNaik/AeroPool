import { formatPaiseToInr, MUMBAI_AIRPORT, OPERATOR_RATE_CARDS_PAISE, VEHICLE_SPECS } from "@aeropool/shared";
import {
  ArrowRight,
  CarFront,
  CheckCircle2,
  Clock,
  IndianRupee,
  PlaneLanding,
  Route,
  ShieldCheck,
  Users,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AccountSwitchButton } from "@/components/auth/account-switch-button";
import { RouteTimeline, VehicleIllustration } from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { webEnv } from "@/lib/env";
import { getServerSession } from "@/lib/server-auth";

async function RolePortalsGrid() {
  const session = await getServerSession();
  const activeRole = session.user?.role ?? null;

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {ACCOUNT_PORTALS.map((portal) => {
        const Icon = portal.icon;
        const mismatch = Boolean(activeRole && activeRole !== portal.role);
        return (
          <Card key={portal.role} className="aero-card-hover flex flex-col justify-between">
            <CardHeader>
              <div className="mb-2 flex items-center justify-between">
                <span
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${portal.accent}`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <Badge variant="outline">{portal.role}</Badge>
              </div>
              <CardTitle className="text-base">{portal.title}</CardTitle>
              <CardDescription>{portal.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {mismatch ? (
                <>
                  <p className="text-[11px] text-slate-500">
                    Currently signed in as <strong className="text-[#0B192C]">{activeRole}</strong>.
                    Switch accounts to access this portal.
                  </p>
                  <AccountSwitchButton
                    redirectUrl={`/sign-in?redirect_url=${encodeURIComponent(portal.href)}`}
                    label={`Switch Account for ${portal.title}`}
                    variant="outline"
                    size="sm"
                    className="w-full"
                  />
                </>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Link
                    href={portal.href}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D9488] hover:text-[#0F766E] hover:underline"
                  >
                    Open {portal.title}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  {!activeRole && portal.role === "DRIVER" && (
                    <Link
                      href="/register/driver"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-[#0B192C] hover:underline"
                    >
                      Register as Partner Driver
                    </Link>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

const ACCOUNT_PORTALS = [
  {
    role: "PASSENGER",
    title: "Passenger Portal",
    href: "/passenger",
    description:
      "Register flights arriving at BOM, compare shared fare savings, lock your seat, verify your boarding OTP, and share live trips.",
    icon: Users,
    accent: "text-[#0D9488] bg-[#F0FDFA]",
  },
  {
    role: "DRIVER",
    title: "Driver Console",
    href: "/driver",
    description:
      "Partner taxi onboarding, terminal readiness, guaranteed-payout ride offers, boarding OTP checks, and settlement tracking.",
    icon: CarFront,
    accent: "text-[#0369A1] bg-[#F0F9FF]",
  },
  {
    role: "ADMIN",
    title: "Administrator Ops",
    href: "/admin",
    description:
      "Govern verifications, vehicles, airport zones, pricing rules, disputes, safety incidents, audit logs, and live analytics.",
    icon: ShieldCheck,
    accent: "text-[#0B192C] bg-slate-100",
  },
] as const;

const JOURNEY_STEPS = [
  {
    step: "01",
    title: "Add Flight & Destination",
    body: "Enter your BOM arrival flight (or manual ETA), terminal, luggage size, and drop-off neighborhood.",
    icon: PlaneLanding,
  },
  {
    step: "02",
    title: "Match Verified Co-Passengers",
    body: "Deterministic routing pairs travelers on overlapping Mumbai corridors within your wait and detour limits.",
    icon: Route,
  },
  {
    step: "03",
    title: "Split Fare & Ride Safely",
    body: "Lock transparent integer-paise quotes, pay securely via Razorpay UPI/Card, board via OTP, and track live.",
    icon: ShieldCheck,
  },
] as const;

const VEHICLE_TIERS = (["SEDAN", "SUV", "XL_VAN"] as const).map((cat) => ({
  category: cat,
  spec: VEHICLE_SPECS[cat],
  rate: OPERATOR_RATE_CARDS_PAISE[cat],
}));

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-65px)] max-w-6xl flex-col gap-10 px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
      {/* Midnight Navy Signature Hero */}
      <section className="aero-hero-bg overflow-hidden rounded-3xl border border-slate-800/80 p-6 text-white shadow-aero-md sm:p-10">
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="space-y-5 lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#38BDF8]/15 px-3 py-1 text-xs font-semibold text-[#38BDF8]">
                <PlaneLanding className="h-3.5 w-3.5" aria-hidden="true" />
                {MUMBAI_AIRPORT.iataCode} • {MUMBAI_AIRPORT.city}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488]/20 px-3 py-1 text-xs font-semibold text-teal-200">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Verified Shared Mobility
              </span>
            </div>

            <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl">
              Arrive at BOM.
              <span className="block text-[#38BDF8]">Share the Ride.</span>
              <span className="block text-white">Split the Fare Fairly.</span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              AeroPool connects verified passengers arriving at{" "}
              <span className="font-semibold text-white">{MUMBAI_AIRPORT.name}</span> along
              compatible Mumbai corridors—reducing individual cab fares while guaranteeing driver
              payouts and OTP-verified pickups.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                href="/sign-up"
                className="inline-flex min-h-[46px] items-center gap-2 rounded-lg bg-[#0D9488] px-6 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0F766E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
              >
                Create Free Account
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/sign-in"
                className="inline-flex min-h-[46px] items-center rounded-lg border border-white/25 bg-white/10 px-6 text-sm font-semibold text-white backdrop-blur-xs transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
              >
                Sign In (Email / Google)
              </Link>
            </div>

            <div className="grid grid-cols-3 gap-3 pt-2 text-xs text-slate-300">
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="font-display text-base font-bold text-white sm:text-lg">T1 & T2</p>
                <p className="text-[11px] text-slate-300">Approved BOM zones</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="font-display text-base font-bold text-[#38BDF8] sm:text-lg">100%</p>
                <p className="text-[11px] text-slate-300">Integer-paise fare math</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <p className="font-display text-base font-bold text-teal-300 sm:text-lg">OTP</p>
                <p className="text-[11px] text-slate-300">Verified cab boarding</p>
              </div>
            </div>
          </div>

          {/* Illustrative Sample Route Card */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-white/15 bg-white p-5 text-[#0B192C] shadow-2xl">
              <div className="flex items-center justify-between gap-2 pb-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Illustrative Corridor Flow
                  </p>
                  <h2 className="font-display text-base font-bold text-[#0B192C]">
                    BOM T2 Shared Sedan
                  </h2>
                </div>
                <Badge variant="teal">Fair Segment Split</Badge>
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4">
                <RouteTimeline
                  originLabel="BOM Terminal 2 (P4 Bay)"
                  stops={[
                    {
                      key: "bandra",
                      label: "Bandra West Corridor",
                      meta: "Drop-off #1 • General area shown for privacy",
                      highlight: true,
                    },
                    {
                      key: "worli",
                      label: "Worli Sea Face Corridor",
                      meta: "Drop-off #2 • Exclusive leg billed transparently",
                    },
                  ]}
                />
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
                <div className="flex items-center gap-2 rounded-lg bg-[#F0FDFA] p-2.5 text-[#0F766E]">
                  <IndianRupee className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Shared Segment</p>
                    <p className="text-[11px] opacity-85">Zero silent fare hikes</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-[#F0F9FF] p-2.5 text-[#0369A1]">
                  <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Wait Caps</p>
                    <p className="text-[11px] opacity-85">Honored across flights</p>
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-slate-500">
                Actual fares, waiting time, and savings are calculated live from route distance and
                verified partner rate cards.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Active Terminals */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-[#0B192C]">
              Active Airport Pickup Zones
            </h2>
            <p className="text-sm text-muted-foreground">
              Designated rideshare bays at {MUMBAI_AIRPORT.name} ({MUMBAI_AIRPORT.iataCode}).
            </p>
          </div>
          <Badge variant="sky">{MUMBAI_AIRPORT.timezone}</Badge>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {MUMBAI_AIRPORT.terminals.map((terminal) => (
            <Card key={terminal.code} className="aero-card-hover">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F0F9FF] text-[#0369A1]">
                      <PlaneLanding className="h-4 w-4" aria-hidden="true" />
                    </span>
                    {terminal.name}
                  </CardTitle>
                  <Badge variant="sky">{terminal.type}</Badge>
                </div>
                <CardDescription>{terminal.pickupZoneLabel}</CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                Anchor: {terminal.latitude.toFixed(4)}, {terminal.longitude.toFixed(4)} • Airport
                Code: {MUMBAI_AIRPORT.iataCode}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* 3-Step Journey */}
      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-[#0B192C]">
          How AeroPool Works
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {JOURNEY_STEPS.map(({ step, title, body, icon: Icon }) => (
            <Card key={step} className="aero-surface">
              <CardHeader className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B192C] text-[#38BDF8]">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-display text-xs font-extrabold tracking-widest text-[#0D9488]">
                    STEP {step}
                  </span>
                </div>
                <CardTitle className="text-base">{title}</CardTitle>
                <CardDescription>{body}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      {/* Vehicle Tiers */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-[#0B192C]">
            Verified Partner Fleet Tiers
          </h2>
          <p className="text-sm text-muted-foreground">
            Automatically sized for passenger seats and luggage units with transparent operator rate
            cards.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {VEHICLE_TIERS.map(({ category, spec, rate }) => (
            <Card key={category} className="aero-card-hover">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <VehicleIllustration category={category} />
                  <Badge variant="outline">{category.replace("_", " ")}</Badge>
                </div>
                <CardTitle className="pt-2 text-base">{spec.label}</CardTitle>
                <CardDescription>
                  Up to {spec.maxSeats} seats • {spec.maxLuggageUnits} luggage units
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-1 text-xs text-muted-foreground tabular-nums">
                <p>
                  Base fare:{" "}
                  <strong className="text-[#0B192C]">{formatPaiseToInr(rate.baseFarePaise)}</strong>
                </p>
                <p>
                  Distance rate:{" "}
                  <strong className="text-[#0B192C]">{formatPaiseToInr(rate.perKmPaise)}/km</strong>{" "}
                  • Airport pickup:{" "}
                  <strong className="text-[#0B192C]">
                    {formatPaiseToInr(rate.airportPickupChargePaise)}
                  </strong>
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Role-Protected Portals */}
      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-[#0B192C]">
          Role-Protected Portals
        </h2>
        <Suspense
          fallback={
            <div className="grid gap-4 md:grid-cols-3">
              {ACCOUNT_PORTALS.map((portal) => (
                <div
                  key={portal.role}
                  className="h-44 rounded-2xl border border-slate-200 bg-slate-50/70"
                />
              ))}
            </div>
          }
        >
          <RolePortalsGrid />
        </Suspense>
      </section>

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-6 text-xs text-muted-foreground">
        <span>
          AeroPool • Mumbai Airport ({MUMBAI_AIRPORT.iataCode}) Shared Mobility • Currency:{" "}
          {MUMBAI_AIRPORT.currency}
        </span>
        <span>Auth Mode: {webEnv.appMode} • Installable PWA</span>
      </footer>
    </main>
  );
}

import { formatPaiseToInr, MUMBAI_AIRPORT, OPERATOR_RATE_CARDS_PAISE, VEHICLE_SPECS } from "@aeropool/shared";
import {
  ArrowRight,
  Briefcase,
  CarFront,
  CheckCircle2,
  IndianRupee,
  PlaneLanding,
  Radio,
  Route,
  ShieldCheck,
  Users,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { AccountSwitchButton } from "@/components/auth/account-switch-button";
import { AirportSearchBar } from "@/components/landing/airport-search-bar";
import { VehicleIllustration } from "@/components/ui/aero-primitives";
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

export const dynamic = "force-dynamic";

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
                  <p className="text-[11px] text-[#64748B]">
                    Currently signed in as <strong className="text-[#0B1426]">{activeRole}</strong>.
                    Switch accounts to access this portal.
                  </p>
                  <AccountSwitchButton
                    redirectUrl={`/sign-in?next=${encodeURIComponent(portal.href)}`}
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
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00897B] hover:text-[#00695C] hover:underline"
                  >
                    Open {portal.title}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  {!activeRole && portal.role === "DRIVER" && (
                    <Link
                      href="/register/driver"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#0B1426] hover:underline"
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

const TRUST_ITEMS = [
  {
    icon: ShieldCheck,
    title: "KYC-Verified Travellers",
    detail: "Every rider & partner driver reviewed before pooling.",
  },
  {
    icon: CheckCircle2,
    title: "4-Digit Boarding OTP",
    detail: "Unique boarding code verified before each pickup.",
  },
  {
    icon: Radio,
    title: "Live Trip Sharing",
    detail: "Consent-based GPS with expiring family share links.",
  },
  {
    icon: IndianRupee,
    title: "Integer-Paise Fare Split",
    detail: "Locked quotes with zero silent fare increases.",
  },
] as const;

const ACCOUNT_PORTALS = [
  {
    role: "PASSENGER",
    title: "Passenger Portal",
    href: "/passenger",
    description:
      "Register BOM arrivals, compare shared fare savings, lock your seat, verify your boarding OTP, and track rides live.",
    icon: Users,
    accent: "text-[#007A6A] bg-[#E6F9F6]",
  },
  {
    role: "DRIVER",
    title: "Driver Console",
    href: "/driver",
    description:
      "Partner taxi onboarding, terminal readiness, guaranteed-payout ride offers, boarding OTP checks, and payouts.",
    icon: CarFront,
    accent: "text-[#0369A1] bg-[#F0F9FF]",
  },
  {
    role: "ADMIN",
    title: "Administrator Ops",
    href: "/admin",
    description:
      "Govern verifications, vehicles, airport zones, pricing rules, disputes, safety incidents, audit logs, and analytics.",
    icon: ShieldCheck,
    accent: "text-[#0B1426] bg-slate-100",
  },
] as const;

const JOURNEY_STEPS = [
  {
    step: "01",
    title: "Add Flight & Destination",
    body: "Enter your BOM arrival flight (or manual ETA), terminal, luggage size, and Mumbai drop-off corridor.",
    icon: PlaneLanding,
  },
  {
    step: "02",
    title: "Match Verified Co-Passengers",
    body: "Deterministic routing pairs riders on overlapping paths within your wait and detour limits.",
    icon: Route,
  },
  {
    step: "03",
    title: "Split Fare & Ride Safely",
    body: "Lock transparent quotes, pay via Razorpay UPI/Card/NetBanking, board via OTP, and track live.",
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
    <main className="mx-auto flex min-h-[calc(100vh-65px)] max-w-6xl flex-col gap-10 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      {/* Editorial Midnight Navy Hero with Real Photography & Live Airport Search */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-[#0B1426] shadow-aero-md">
        <div className="absolute inset-0">
          <Image
            src="/images/hero-airport-transfer.jpg"
            alt="Executive sedan and SUV waiting at Mumbai Airport international arrivals curbside at dusk"
            fill
            priority
            sizes="(max-width: 1200px) 100vw, 1152px"
            className="object-cover object-center opacity-70"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#0B1426] via-[#0B1426]/85 to-[#0B1426]/40"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#0B1426] via-transparent to-[#0B1426]/35"
          />
        </div>

        <div className="relative z-10 flex flex-col gap-7 p-6 sm:p-10 lg:p-12">
          <div className="max-w-2xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/15 px-3 py-1 text-xs font-semibold text-[#38BDF8]">
                <PlaneLanding className="h-3.5 w-3.5" aria-hidden="true" />
                {MUMBAI_AIRPORT.iataCode} · {MUMBAI_AIRPORT.city}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-[#16A34A]/20 px-3 py-1 text-xs font-semibold text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Verified Shared Transfers
              </span>
            </div>

            <h1 className="font-display text-3xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl">
              Share the Airport Ride.
              <span className="block text-[#38BDF8]">Keep the Comfort.</span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-200 sm:text-base">
              Flight-aware shared cabs from{" "}
              <span className="font-semibold text-white">{MUMBAI_AIRPORT.name}</span> T1 & T2.
              Split fares transparently with verified co-passengers along your corridor.
            </p>
          </div>

          <AirportSearchBar />

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4 text-xs text-slate-300">
            <div className="flex flex-wrap items-center gap-4">
              <span>T1 Domestic & T2 International bays</span>
              <span className="hidden sm:inline">•</span>
              <span className="text-emerald-300 font-semibold">Upfront solo vs. shared savings</span>
            </div>
            <div className="flex items-center gap-3">
              <Link
                href="/sign-in"
                className="font-semibold text-white underline-offset-4 hover:text-[#38BDF8] hover:underline"
              >
                Sign In
              </Link>
              <Link
                href="/sign-up"
                className="font-semibold text-[#00BFA6] underline-offset-4 hover:text-[#38BDF8] hover:underline"
              >
                Create Account
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Trust & Verification Strip */}
      <section aria-label="Trust and safety highlights" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TRUST_ITEMS.map(({ icon: Icon, title, detail }) => (
          <div
            key={title}
            className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-aero"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#16A34A]">
              <Icon className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="space-y-0.5">
              <p className="font-display text-sm font-bold text-[#0B1426]">{title}</p>
              <p className="text-xs leading-relaxed text-[#64748B]">{detail}</p>
            </div>
          </div>
        ))}
      </section>

      {/* 3-Step Journey */}
      <section className="space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-[#0B1426] sm:text-2xl">
            How AeroPool Works
          </h2>
          <p className="text-sm text-[#64748B]">
            Deterministic matching built for airport certainty—not guesswork.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {JOURNEY_STEPS.map(({ step, title, body, icon: Icon }) => (
            <Card key={step} className="aero-surface">
              <CardHeader className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B1426] text-[#38BDF8]">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-display text-xs font-extrabold tracking-widest text-[#00897B]">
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

      {/* Transparent Vehicle Tiers & Operator Rates */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-[#0B1426] sm:text-2xl">
              Verified Partner Fleet Tiers
            </h2>
            <p className="text-sm text-[#64748B]">
              Automatically matched to seat count and luggage units with fixed operator rate cards.
            </p>
          </div>
          <Badge variant="emerald">Tolls & pickup shown upfront</Badge>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {VEHICLE_TIERS.map(({ category, spec, rate }) => (
            <Card key={category} className="aero-card-hover">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <VehicleIllustration category={category} />
                  <Badge variant="sky">{category.replace("_", " ")}</Badge>
                </div>
                <CardTitle className="pt-2 text-base">{spec.label}</CardTitle>
                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-medium text-[#0B1426]">
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5">
                    <Users className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                    {spec.maxSeats} seats
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5">
                    <Briefcase className="h-3.5 w-3.5 text-[#00897B]" aria-hidden="true" />
                    {spec.maxLuggageUnits} luggage units
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-1 border-t border-slate-100 pt-3 text-xs text-[#64748B] tabular-nums">
                <p className="flex justify-between">
                  <span>Base fare</span>
                  <strong className="text-[#0B1426]">{formatPaiseToInr(rate.baseFarePaise)}</strong>
                </p>
                <p className="flex justify-between">
                  <span>Distance rate</span>
                  <strong className="text-[#0B1426]">{formatPaiseToInr(rate.perKmPaise)}/km</strong>
                </p>
                <p className="flex justify-between">
                  <span>Airport pickup</span>
                  <strong className="text-[#0B1426]">
                    {formatPaiseToInr(rate.airportPickupChargePaise)}
                  </strong>
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Active Terminals */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-[#0B1426]">
              Active Airport Pickup Zones
            </h2>
            <p className="text-sm text-[#64748B]">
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

      {/* Role-Protected Portals */}
      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-[#0B1426]">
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

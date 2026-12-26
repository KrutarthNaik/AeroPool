import {
  formatPaiseToInr,
  MUMBAI_AIRPORT,
  OPERATOR_RATE_CARDS_PAISE,
  VEHICLE_SPECS,
} from "@aeropool/shared";
import {
  ArrowRight,
  Briefcase,
  CarFront,
  CheckCircle2,
  KeyRound,
  MapPin,
  PhoneCall,
  PlaneLanding,
  Radio,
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
import { Card, CardContent } from "@/components/ui/card";
import { getServerSession } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

const ACCOUNT_PORTALS = [
  {
    role: "PASSENGER",
    title: "Passenger Portal",
    href: "/passenger",
    detail: "Plan BOM arrivals, match rides, track live, and pay after drop-off.",
  },
  {
    role: "DRIVER",
    title: "Partner Driver Console",
    href: "/driver",
    detail: "Accept shared airport offers, verify OTPs, and manage daily earnings.",
  },
  {
    role: "ADMIN",
    title: "Administrator Ops",
    href: "/admin",
    detail: "Verifications, fleet compliance, pricing rules, disputes, and safety.",
  },
] as const;

async function PortalAccessRow() {
  const session = await getServerSession();
  const activeRole = session.user?.role ?? null;

  return (
    <div className="grid gap-3 md:grid-cols-3">
      {ACCOUNT_PORTALS.map((portal) => {
        const mismatch = Boolean(activeRole && activeRole !== portal.role);
        return (
          <div
            key={portal.role}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="space-y-1">
              <p className="font-display text-sm font-bold text-[#0F172A]">{portal.title}</p>
              <p className="text-xs leading-relaxed text-[#64748B]">{portal.detail}</p>
            </div>
            {mismatch ? (
              <AccountSwitchButton
                redirectUrl={`/sign-in?next=${encodeURIComponent(portal.href)}`}
                label={`Switch to ${portal.role.toLowerCase()} account`}
                variant="outline"
                size="sm"
                className="w-fit"
              />
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <Link
                  href={portal.href}
                  className="inline-flex items-center gap-1 font-semibold text-[#0F766E] hover:underline"
                >
                  Open portal
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                {!activeRole && portal.role === "DRIVER" && (
                  <Link
                    href="/register/driver"
                    className="font-medium text-[#64748B] hover:text-[#0F172A] hover:underline"
                  >
                    Apply as driver
                  </Link>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const STEPS = [
  {
    number: "01",
    title: "Add flight & destination",
    body: "Enter your BOM arrival flight (or manual time), terminal, seat count, and drop-off pin.",
  },
  {
    number: "02",
    title: "Match verified riders",
    body: "Compare compatible shared rides by total fare, savings, wait time, and drop-off order.",
  },
  {
    number: "03",
    title: "Board with OTP, pay after",
    body: "Confirm your locked quote upfront, verify your 4-digit boarding OTP, and pay after drop-off via UPI or cash.",
  },
] as const;

const SAFETY_PILLARS = [
  {
    icon: ShieldCheck,
    title: "Verified co-passengers & drivers",
    body: "Every rider and partner driver passes identity and document review before pooling.",
  },
  {
    icon: Users,
    title: "Women-only & No Solo Leg options",
    body: "Opt into verified women-only pools, woman-driver preference, or avoid being dropped last alone.",
  },
  {
    icon: KeyRound,
    title: "Individual 4-digit boarding OTP",
    body: "Every passenger boards using a private code verified by the assigned driver at pickup.",
  },
  {
    icon: Radio,
    title: "Guardian Mode & trip sharing",
    body: "Share a time-limited live tracking link that ends automatically after your drop-off.",
  },
] as const;

const VEHICLE_TIERS = (["SEDAN", "SUV", "XL_VAN"] as const).map((cat) => ({
  category: cat,
  spec: VEHICLE_SPECS[cat],
  rate: OPERATOR_RATE_CARDS_PAISE[cat],
}));

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-56px)] max-w-6xl flex-col gap-12 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#0B1426] shadow-aero-md">
        <div className="absolute inset-0">
          <Image
            src="/images/hero-airport-transfer.jpg"
            alt="Sedan and SUV waiting at Mumbai Airport arrivals curbside at dusk"
            fill
            priority
            sizes="(max-width: 1200px) 100vw, 1152px"
            className="object-cover object-center opacity-60"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#0B1426]/95 via-[#0B1426]/82 to-[#0B1426]/45"
          />
        </div>

        <div className="relative z-10 flex flex-col gap-7 p-6 sm:p-10 lg:p-12">
          <div className="max-w-2xl space-y-3.5">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-teal-300">
              <PlaneLanding className="h-3.5 w-3.5" aria-hidden="true" />
              Mumbai Airport ({MUMBAI_AIRPORT.iataCode}) · T1 & T2
            </p>
            <h1 className="font-display text-3xl font-extrabold leading-[1.12] tracking-tight text-white sm:text-5xl">
              Shared airport rides from Mumbai, built around your flight.
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-200 sm:text-base">
              Travel with verified co-passengers heading your way, see your exact fare split upfront,
              and pay after reaching your destination via UPI or cash.
            </p>
          </div>

          <AirportSearchBar />

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-4 text-xs text-slate-200">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-teal-300" aria-hidden="true" />
                Zero advance payment required
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-teal-300" aria-hidden="true" />
                Locked quotes — no silent increases
              </span>
            </div>
            <div className="flex items-center gap-4">
              <Link href="/sign-in" className="font-semibold text-white hover:underline">
                Sign in
              </Link>
              <Link href="/sign-up" className="font-semibold text-teal-300 hover:underline">
                Create account
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section aria-labelledby="how-it-works-heading" className="space-y-5">
        <div className="max-w-xl space-y-1">
          <h2
            id="how-it-works-heading"
            className="font-display text-2xl font-bold tracking-tight text-[#0F172A]"
          >
            How AeroPool works
          </h2>
          <p className="text-sm text-[#64748B]">
            Three clear steps from arrivals gate to your doorstep.
          </p>
        </div>
        <div className="grid gap-6 border-t border-slate-200 pt-6 md:grid-cols-3">
          {STEPS.map((step) => (
            <div key={step.number} className="space-y-2">
              <span className="font-display text-xs font-bold tracking-widest text-[#0F766E]">
                {step.number}
              </span>
              <h3 className="font-display text-base font-bold text-[#0F172A]">{step.title}</h3>
              <p className="text-sm leading-relaxed text-[#475569]">{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Transparent Fare Splitting & Fleet Tiers */}
      <section aria-labelledby="fleet-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="space-y-1">
            <h2
              id="fleet-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#0F172A]"
            >
              Transparent pricing & partner fleet
            </h2>
            <p className="max-w-xl text-sm text-[#64748B]">
              Shared route segments are split proportionally among riders; exclusive detours stay
              attributed to the rider who needs them.
            </p>
          </div>
          <Badge variant="emerald">Fixed BOM operator rate card</Badge>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {VEHICLE_TIERS.map(({ category, spec, rate }) => (
            <Card key={category} className="aero-card-hover">
              <CardContent className="space-y-4 p-5">
                <div className="flex items-center justify-between gap-2">
                  <VehicleIllustration category={category} />
                  <Badge variant="outline">{category.replace("_", " ")}</Badge>
                </div>
                <div className="space-y-1">
                  <h3 className="font-display text-base font-bold text-[#0F172A]">{spec.label}</h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#475569]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
                      Up to {spec.maxSeats} seats
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Briefcase className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
                      {spec.maxLuggageUnits} luggage units
                    </span>
                  </div>
                </div>
                <dl className="space-y-1.5 border-t border-slate-100 pt-3 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Base fare</dt>
                    <dd className="font-semibold text-[#0F172A]">
                      {formatPaiseToInr(rate.baseFarePaise)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Per kilometre</dt>
                    <dd className="font-semibold text-[#0F172A]">
                      {formatPaiseToInr(rate.perKmPaise)}/km
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Airport pickup fee</dt>
                    <dd className="font-semibold text-[#0F172A]">
                      {formatPaiseToInr(rate.airportPickupChargePaise)}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* AeroShield Safety */}
      <section
        aria-labelledby="aeroshield-heading"
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-aero sm:p-8"
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-sm space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#0F766E]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              AeroShield Safety
            </span>
            <h2
              id="aeroshield-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#0F172A]"
            >
              Built for safe shared travel, day or night.
            </h2>
            <p className="text-sm leading-relaxed text-[#475569]">
              Privacy and verification are mandatory gates in every match — never optional badges.
            </p>
            <p className="flex items-start gap-1.5 pt-2 text-[11px] leading-relaxed text-[#64748B]">
              <PhoneCall className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#DC2626]" aria-hidden="true" />
              Emergency alerts provide direct manual dialling (112 / 100 / 1091) and log incidents
              for review; emergency services are not automatically contacted.
            </p>
          </div>

          <div className="grid flex-1 gap-4 sm:grid-cols-2">
            {SAFETY_PILLARS.map(({ icon: Icon, title, body }) => (
              <div
                key={title}
                className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4"
              >
                <Icon className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
                <h3 className="font-display text-sm font-bold text-[#0F172A]">{title}</h3>
                <p className="text-xs leading-relaxed text-[#475569]">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Active Terminals */}
      <section aria-labelledby="terminals-heading" className="space-y-4">
        <div className="space-y-1">
          <h2
            id="terminals-heading"
            className="font-display text-xl font-bold tracking-tight text-[#0F172A]"
          >
            Active pickup bays at {MUMBAI_AIRPORT.name}
          </h2>
          <p className="text-sm text-[#64748B]">
            Designated rideshare pickup zones for partner taxis.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {MUMBAI_AIRPORT.terminals.map((terminal) => (
            <div
              key={terminal.code}
              className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-white p-4"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#0B1426]">
                <MapPin className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-display text-sm font-bold text-[#0F172A]">{terminal.name}</p>
                  <Badge variant="secondary">{terminal.type}</Badge>
                </div>
                <p className="text-xs text-[#475569]">{terminal.pickupZoneLabel}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Portals */}
      <section aria-labelledby="portals-heading" className="space-y-3 border-t border-slate-200 pt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="portals-heading"
            className="font-display text-base font-bold text-[#0F172A]"
          >
            Access AeroPool portals
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
            <CarFront className="h-3.5 w-3.5" aria-hidden="true" />
            Registered partner taxi operators only
          </span>
        </div>
        <Suspense
          fallback={
            <div className="grid gap-3 md:grid-cols-3">
              {ACCOUNT_PORTALS.map((portal) => (
                <div
                  key={portal.role}
                  className="h-28 rounded-xl border border-slate-200 bg-slate-50"
                />
              ))}
            </div>
          }
        >
          <PortalAccessRow />
        </Suspense>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-5 text-xs text-[#64748B]">
        <span>
          © AeroPool · {MUMBAI_AIRPORT.city} ({MUMBAI_AIRPORT.iataCode}) · Currency:{" "}
          {MUMBAI_AIRPORT.currency}
        </span>
        <span>Installable mobile web app</span>
      </footer>
    </main>
  );
}

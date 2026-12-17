import { MUMBAI_AIRPORT } from "@aeropool/shared";
import { CarFront, PlaneLanding, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { webEnv } from "@/lib/env";

const ACCOUNT_PORTALS = [
  {
    role: "PASSENGER",
    title: "Passenger Portal",
    href: "/passenger",
    description:
      "Verified passenger identity onboarding, BOM terminal preference, and upcoming flight-aware ride pooling.",
    icon: Users,
  },
  {
    role: "DRIVER",
    title: "Driver Console",
    href: "/driver",
    description:
      "Driver license, RC, and vehicle capacity verification with terminal pickup readiness.",
    icon: CarFront,
  },
  {
    role: "ADMIN",
    title: "Administrator Ops",
    href: "/admin",
    description:
      "Provisioned administrator governance for reviewing passenger and driver verification queues.",
    icon: ShieldCheck,
  },
] as const;

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-57px)] max-w-5xl flex-col justify-between px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-8">
        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>AeroPool Platform</Badge>
            <Badge variant="secondary">
              Initial Hub: {MUMBAI_AIRPORT.iataCode} ({MUMBAI_AIRPORT.city})
            </Badge>
            <Badge variant="outline">Auth Mode: {webEnv.appMode}</Badge>
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Flight-Aware Shared Airport Mobility
          </h1>
          <p className="max-w-2xl text-base text-muted-foreground">
            Connecting verified passengers along compatible routes from{" "}
            <span className="font-medium text-foreground">{MUMBAI_AIRPORT.name}</span> to
            share premium cabs, lower individual fares, and deliver predictable driver
            earnings.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/login"
              className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Sign In with Phone OTP
            </Link>
            <Link
              href="/register"
              className="inline-flex h-10 items-center rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-secondary"
            >
              Register Passenger / Driver
            </Link>
          </div>
        </header>

        <section className="grid gap-4 md:grid-cols-2">
          {MUMBAI_AIRPORT.terminals.map((terminal) => (
            <Card key={terminal.code}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <PlaneLanding className="h-4 w-4 text-primary" />
                    {terminal.name}
                  </CardTitle>
                  <Badge variant="secondary">{terminal.type}</Badge>
                </div>
                <CardDescription>{terminal.pickupZoneLabel}</CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Coordinates: {terminal.latitude.toFixed(4)}, {terminal.longitude.toFixed(4)} •{" "}
                Timezone: {MUMBAI_AIRPORT.timezone}
              </CardContent>
            </Card>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">
            Role-Protected Account Portals
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            {ACCOUNT_PORTALS.map((portal) => {
              const Icon = portal.icon;
              return (
                <Card key={portal.role} className="flex flex-col justify-between">
                  <CardHeader>
                    <div className="mb-2 flex items-center justify-between">
                      <Icon className="h-5 w-5 text-primary" />
                      <Badge variant="outline">{portal.role}</Badge>
                    </div>
                    <CardTitle>{portal.title}</CardTitle>
                    <CardDescription>{portal.description}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Link
                      href={portal.href}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      Open {portal.title} →
                    </Link>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      </div>

      <footer className="mt-10 border-t border-border pt-6 text-xs text-muted-foreground">
        AeroPool PWA Foundation • API Target: {webEnv.apiUrl} • Currency:{" "}
        {MUMBAI_AIRPORT.currency}
      </footer>
    </main>
  );
}

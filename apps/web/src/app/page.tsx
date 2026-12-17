import { MUMBAI_AIRPORT } from "@aeropool/shared";
import { CarFront, PlaneLanding, ShieldCheck, Users } from "lucide-react";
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
    description:
      "Flight-aware matching, seat & luggage capacity booking, transparent split fares, and live safety tracking.",
    icon: Users,
    status: "Architecture Scaffolded",
  },
  {
    role: "DRIVER",
    title: "Driver Console",
    description:
      "Terminal pickup allocation, multi-destination route guidance, delay waiting updates, and predictable payouts.",
    icon: CarFront,
    status: "Architecture Scaffolded",
  },
  {
    role: "ADMIN",
    title: "Administrator Ops",
    description:
      "Passenger & driver verification, BOM terminal bay oversight, commission rules, and refund governance.",
    icon: ShieldCheck,
    status: "Architecture Scaffolded",
  },
] as const;

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-between px-4 py-10 sm:px-6 lg:px-8">
      <div className="space-y-8">
        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>AeroPool Platform</Badge>
            <Badge variant="secondary">
              Initial Hub: {MUMBAI_AIRPORT.iataCode} ({MUMBAI_AIRPORT.city})
            </Badge>
            <Badge variant="outline">Client Mode: {webEnv.appMode}</Badge>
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
            Account Portals (Modular Monolith Baseline)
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
                    <span className="text-xs font-medium text-muted-foreground">
                      Status: {portal.status}
                    </span>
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

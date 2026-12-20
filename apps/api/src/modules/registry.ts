export interface DomainModuleDescriptor {
  name: string;
  responsibility: string;
  status: "scaffolded" | "active";
}

export const DOMAIN_MODULES: readonly DomainModuleDescriptor[] = [
  {
    name: "auth",
    responsibility: "Clerk JWT verification and Passenger/Driver/Admin RBAC",
    status: "active",
  },
  {
    name: "users",
    responsibility: "Passenger verification, driver profiles, and emergency safety contacts",
    status: "scaffolded",
  },
  {
    name: "flights",
    responsibility:
      "Aviationstack HTTPS flight lookup, delay detection, free-tier quota budgeting, and smart waiting windows",
    status: "active",
  },
  {
    name: "matching",
    responsibility:
      "Deterministic flight-aware & cross-flight passenger matching with PostGIS pre-filtering, route matrix, capacity & transactional allocation",
    status: "active",
  },
  {
    name: "routing",
    responsibility:
      "Geoapify autocomplete, geocoding, reverse geocoding, routing, route matrix, and PostGIS spatial queries",
    status: "active",
  },
  {
    name: "fares",
    responsibility:
      "Integer-paise route-segment fare splitting, exact rounding, platform commission, and driver payout",
    status: "active",
  },
  {
    name: "rides",
    responsibility:
      "Shared ride bookings, time-limited seat reservations, smart waiting, 11-state lifecycle, and quote re-acceptance",
    status: "active",
  },
  {
    name: "payments",
    responsibility: "Razorpay orders, captures, driver settlements, commissions, and refunds",
    status: "scaffolded",
  },
  {
    name: "notifications",
    responsibility: "OneSignal web push alerts and ride status notifications",
    status: "scaffolded",
  },
  {
    name: "admin",
    responsibility: "Administrator oversight and Mumbai Airport (BOM) operations controls",
    status: "scaffolded",
  },
] as const;

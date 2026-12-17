export interface DomainModuleDescriptor {
  name: string;
  responsibility: string;
  status: "scaffolded" | "active";
}

export const DOMAIN_MODULES: readonly DomainModuleDescriptor[] = [
  {
    name: "auth",
    responsibility: "Firebase Auth token verification and Passenger/Driver/Admin RBAC",
    status: "scaffolded",
  },
  {
    name: "users",
    responsibility: "Passenger verification, driver profiles, and emergency safety contacts",
    status: "scaffolded",
  },
  {
    name: "flights",
    responsibility: "FlightAware AeroAPI integration, delay detection, and smart waiting windows",
    status: "scaffolded",
  },
  {
    name: "matching",
    responsibility: "Flight-aware & cross-flight passenger matching with seat/luggage capacity",
    status: "scaffolded",
  },
  {
    name: "routing",
    responsibility: "Google Maps multi-destination optimization and PostGIS spatial queries",
    status: "scaffolded",
  },
  {
    name: "fares",
    responsibility: "Intelligent individual fare splitting and platform commission computation",
    status: "scaffolded",
  },
  {
    name: "rides",
    responsibility: "Driver allocation, ride lifecycle management, live tracking, and safety",
    status: "scaffolded",
  },
  {
    name: "payments",
    responsibility: "Razorpay orders, captures, driver settlements, commissions, and refunds",
    status: "scaffolded",
  },
  {
    name: "notifications",
    responsibility: "Firebase Cloud Messaging alerts and ride status notifications",
    status: "scaffolded",
  },
  {
    name: "admin",
    responsibility: "Administrator oversight and Mumbai Airport (BOM) operations controls",
    status: "scaffolded",
  },
] as const;

import { z } from "zod";

export const ACCOUNT_ROLES = ["PASSENGER", "DRIVER", "ADMIN"] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export const AccountRoleSchema = z.enum(ACCOUNT_ROLES);

export const INTEGRATION_MODES = ["mock", "sandbox", "live"] as const;
export type IntegrationMode = (typeof INTEGRATION_MODES)[number];

export const IntegrationModeSchema = z.enum(INTEGRATION_MODES);

export interface IntegrationStatusMap {
  auth: "mock" | "live";
  maps: "mock" | "live";
  flights: IntegrationMode;
  razorpay: IntegrationMode;
  notifications: "mock" | "live";
}

export interface ApiHealthResponse {
  success: true;
  service: "aeropool-api";
  environment: "development" | "test" | "production";
  activeAirport: "BOM";
  timestamp: string;
  integrations: IntegrationStatusMap;
  modules: readonly string[];
}

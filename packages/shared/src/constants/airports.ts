export interface AirportTerminal {
  code: string;
  name: string;
  type: "DOMESTIC" | "INTERNATIONAL";
  pickupZoneLabel: string;
  latitude: number;
  longitude: number;
}

export interface AirportConfig {
  iataCode: "BOM";
  icaoCode: "VABB";
  name: string;
  city: string;
  countryCode: "IN";
  timezone: "Asia/Kolkata";
  currency: "INR";
  latitude: number;
  longitude: number;
  terminals: readonly AirportTerminal[];
}

export const MUMBAI_AIRPORT: AirportConfig = {
  iataCode: "BOM",
  icaoCode: "VABB",
  name: "Chhatrapati Shivaji Maharaj International Airport",
  city: "Mumbai",
  countryCode: "IN",
  timezone: "Asia/Kolkata",
  currency: "INR",
  latitude: 19.0896,
  longitude: 72.8656,
  terminals: [
    {
      code: "T1",
      name: "Terminal 1 (Santacruz Domestic)",
      type: "DOMESTIC",
      pickupZoneLabel: "T1 Arrivals Rideshare Bay",
      latitude: 19.0933,
      longitude: 72.8548,
    },
    {
      code: "T2",
      name: "Terminal 2 (Sahar International & Domestic)",
      type: "INTERNATIONAL",
      pickupZoneLabel: "T2 P4 Arrivals Rideshare Zone",
      latitude: 19.0968,
      longitude: 72.8744,
    },
  ],
} as const;

export const SUPPORTED_AIRPORTS = {
  BOM: MUMBAI_AIRPORT,
} as const;

export type SupportedAirportCode = keyof typeof SUPPORTED_AIRPORTS;

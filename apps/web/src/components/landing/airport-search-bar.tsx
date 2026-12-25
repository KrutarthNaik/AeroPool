"use client";

import { ArrowRight, MapPin, PlaneLanding, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

const QUICK_CORRIDORS = ["Bandra West", "BKC", "Powai", "Lower Parel", "South Mumbai"];

/**
 * Interactive BOM terminal-to-destination search widget inspired by international
 * airport transfer platforms. Routes directly into /passenger with pre-filled query params.
 */
export function AirportSearchBar() {
  const router = useRouter();
  const [terminal, setTerminal] = useState<"T1" | "T2">("T2");
  const [destination, setDestination] = useState("");
  const [flight, setFlight] = useState("");
  const [seats, setSeats] = useState("1");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const params = new URLSearchParams({ terminal, seats });
    if (destination.trim()) params.set("destination", destination.trim());
    if (flight.trim()) params.set("flight", flight.trim().toUpperCase());
    router.push(`/passenger?${params.toString()}`);
  }

  return (
    <div className="space-y-3">
      <form
        onSubmit={handleSubmit}
        className="aero-glass rounded-2xl border border-white/65 p-2.5 shadow-2xl sm:p-3"
      >
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[1.05fr_1.45fr_0.9fr_0.55fr_auto] lg:items-center">
          <label className="flex flex-col rounded-xl bg-slate-50 px-3.5 py-2 text-left transition-colors focus-within:bg-white focus-within:ring-2 focus-within:ring-[#00BFA6]">
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              <PlaneLanding className="h-3 w-3 text-[#00897B]" aria-hidden="true" />
              Pickup Airport
            </span>
            <select
              value={terminal}
              onChange={(e) => setTerminal(e.target.value as "T1" | "T2")}
              className="mt-0.5 w-full bg-transparent text-sm font-semibold text-[#0B1426] focus:outline-none"
            >
              <option value="T2">BOM T2 · International</option>
              <option value="T1">BOM T1 · Domestic</option>
            </select>
          </label>

          <label className="flex flex-col rounded-xl bg-slate-50 px-3.5 py-2 text-left transition-colors focus-within:bg-white focus-within:ring-2 focus-within:ring-[#00BFA6]">
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              <MapPin className="h-3 w-3 text-[#00897B]" aria-hidden="true" />
              Drop-off Destination
            </span>
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Address, landmark or city..."
              className="mt-0.5 w-full bg-transparent text-sm font-medium text-[#0B1426] placeholder:text-[#64748B]/75 focus:outline-none"
            />
          </label>

          <label className="flex flex-col rounded-xl bg-slate-50 px-3.5 py-2 text-left transition-colors focus-within:bg-white focus-within:ring-2 focus-within:ring-[#00BFA6]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Flight # (Optional)
            </span>
            <input
              type="text"
              value={flight}
              onChange={(e) => setFlight(e.target.value.toUpperCase())}
              placeholder="e.g. 6E501"
              className="mt-0.5 w-full bg-transparent text-sm font-medium uppercase text-[#0B1426] placeholder:normal-case placeholder:text-[#64748B]/75 focus:outline-none"
            />
          </label>

          <label className="flex flex-col rounded-xl bg-slate-50 px-3.5 py-2 text-left transition-colors focus-within:bg-white focus-within:ring-2 focus-within:ring-[#00BFA6]">
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              <Users className="h-3 w-3 text-[#00897B]" aria-hidden="true" />
              Seats
            </span>
            <select
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              className="mt-0.5 w-full bg-transparent text-sm font-semibold text-[#0B1426] focus:outline-none"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <Button
            type="submit"
            variant="teal"
            size="xl"
            className="w-full rounded-xl font-bold lg:w-auto lg:px-6"
          >
            Find Cab
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-slate-300">Popular corridors:</span>
        {QUICK_CORRIDORS.map((area) => (
          <button
            key={area}
            type="button"
            onClick={() => setDestination(area)}
            className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:border-[#00BFA6] hover:bg-[#00BFA6]/20"
          >
            {area}
          </button>
        ))}
      </div>
    </div>
  );
}

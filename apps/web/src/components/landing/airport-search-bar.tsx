"use client";

import { ArrowRight, MapPin, PlaneLanding, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

const QUICK_CORRIDORS = ["Bandra West", "BKC", "Powai", "Lower Parel", "South Mumbai"];

/**
 * Clean, solid-white elevated airport transfer search bar inspired by
 * international mobility platforms. Routes directly to /passenger with pre-filled params.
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
        aria-label="Search shared airport rides from Mumbai Airport"
        className="rounded-xl border border-slate-200/80 bg-white p-2 shadow-aero-md sm:p-2.5"
      >
        <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-[1.05fr_1.5fr_0.9fr_0.55fr_auto] lg:items-center lg:gap-0">
          <label className="flex flex-col rounded-lg px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-within:bg-slate-50 lg:border-r lg:border-slate-200">
            <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              <PlaneLanding className="h-3 w-3 text-[#0D9488]" aria-hidden="true" />
              Pickup Terminal
            </span>
            <select
              value={terminal}
              onChange={(e) => setTerminal(e.target.value as "T1" | "T2")}
              className="mt-0.5 w-full bg-transparent text-sm font-semibold text-[#0F172A] focus:outline-none"
            >
              <option value="T2">BOM T2 · International</option>
              <option value="T1">BOM T1 · Domestic</option>
            </select>
          </label>

          <label className="flex flex-col rounded-lg px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-within:bg-slate-50 lg:border-r lg:border-slate-200">
            <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              <MapPin className="h-3 w-3 text-[#0D9488]" aria-hidden="true" />
              Destination
            </span>
            <input
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Area, landmark or address"
              className="mt-0.5 w-full bg-transparent text-sm font-medium text-[#0F172A] placeholder:text-[#64748B]/75 focus:outline-none"
            />
          </label>

          <label className="flex flex-col rounded-lg px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-within:bg-slate-50 lg:border-r lg:border-slate-200">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              Flight (Optional)
            </span>
            <input
              type="text"
              value={flight}
              onChange={(e) => setFlight(e.target.value.toUpperCase())}
              placeholder="e.g. 6E501"
              className="mt-0.5 w-full bg-transparent text-sm font-medium uppercase text-[#0F172A] placeholder:normal-case placeholder:text-[#64748B]/75 focus:outline-none"
            />
          </label>

          <label className="flex flex-col rounded-lg px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-within:bg-slate-50">
            <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              <Users className="h-3 w-3 text-[#0D9488]" aria-hidden="true" />
              Seats
            </span>
            <select
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              className="mt-0.5 w-full bg-transparent text-sm font-semibold text-[#0F172A] focus:outline-none"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <div className="pt-1 sm:col-span-2 lg:col-span-1 lg:pl-2 lg:pt-0">
            <Button
              type="submit"
              variant="teal"
              size="xl"
              className="w-full rounded-lg font-semibold lg:w-auto lg:px-6"
            >
              Find Rides
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="mr-1 font-medium text-slate-300">Popular drops:</span>
        {QUICK_CORRIDORS.map((area) => (
          <button
            key={area}
            type="button"
            onClick={() => setDestination(area)}
            className="rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-medium text-white transition-colors hover:border-teal-300 hover:bg-white/20"
          >
            {area}
          </button>
        ))}
      </div>
    </div>
  );
}

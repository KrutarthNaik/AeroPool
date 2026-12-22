import { PhoneCall, WifiOff } from "lucide-react";
import Link from "next/link";

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center gap-4 px-4 py-12 text-center">
      <div className="rounded-full bg-slate-100 p-4 text-slate-700">
        <WifiOff className="h-8 w-8" />
      </div>
      <h1 className="text-xl font-bold tracking-tight">You appear to be offline</h1>
      <p className="text-sm text-muted-foreground">
        AeroPool does not cache personal trip records, boarding OTPs, or payment information
        offline. Reconnect to view live ride updates and tracking.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link
          href="/"
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          Retry Connection
        </Link>
        <a
          href="tel:112"
          className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm font-medium text-red-800 hover:bg-red-100"
        >
          <PhoneCall className="h-4 w-4" />
          Call Emergency 112
        </a>
      </div>
      <p className="text-xs text-muted-foreground">
        Mumbai Police: <a href="tel:100" className="underline">100</a> • Women&apos;s Helpline:{" "}
        <a href="tel:1091" className="underline">1091</a>
      </p>
    </main>
  );
}

import { PhoneCall, WifiOff } from "lucide-react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-[75vh] max-w-md items-center justify-center px-4 py-12">
      <Card className="w-full text-center">
        <CardContent className="space-y-4 pt-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B192C] text-[#38BDF8]">
            <WifiOff className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#0B192C]">
            You appear to be offline
          </h1>
          <p className="text-sm text-muted-foreground">
            AeroPool never caches personal trip records, boarding OTPs, or payment details offline.
            Reconnect to view live ride updates and tracking.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5 pt-2">
            <Link
              href="/"
              className="inline-flex min-h-[42px] items-center rounded-lg bg-[#0B192C] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#142B47]"
            >
              Retry Connection
            </Link>
            <a
              href="tel:112"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-4 text-sm font-semibold text-rose-800 hover:bg-rose-100"
            >
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              Call Emergency 112
            </a>
          </div>
          <p className="pt-2 text-xs text-muted-foreground">
            Mumbai Police:{" "}
            <a href="tel:100" className="font-semibold text-[#0B192C] underline">
              100
            </a>{" "}
            • Women&apos;s Helpline:{" "}
            <a href="tel:1091" className="font-semibold text-[#0B192C] underline">
              1091
            </a>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}

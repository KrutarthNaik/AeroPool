import { Plane } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AccountSwitchButton } from "@/components/auth/account-switch-button";
import { webEnv } from "@/lib/env";
import { getDashboardPathForRole } from "@/lib/route-guard";
import { getServerSession } from "@/lib/server-auth";

async function NavbarAuthControls() {
  const session = await getServerSession();
  const user = session.user;

  return (
    <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-2 text-sm">
      {!session.isSignedIn ? (
        <>
          <Link
            href="/sign-in"
            className="inline-flex min-h-[38px] items-center rounded-lg px-3.5 py-1.5 font-medium text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
          >
            Sign In
          </Link>
          <Link
            href="/sign-up"
            className="inline-flex min-h-[38px] items-center rounded-lg bg-[#00BFA6] px-4 py-1.5 font-semibold text-[#0B1426] shadow-sm transition-colors hover:bg-[#00A892] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
          >
            Get Started
          </Link>
        </>
      ) : (
        <>
          {user ? (
            <>
              <Link
                href={getDashboardPathForRole(user.role)}
                className="inline-flex min-h-[38px] items-center rounded-lg px-3.5 py-1.5 font-medium text-slate-100 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
              >
                Dashboard
              </Link>
              <span className="hidden rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/15 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#38BDF8] sm:inline-flex">
                {user.role}
              </span>
              {(user.email ?? session.authEmail) && (
                <span
                  className="hidden max-w-[180px] truncate text-xs text-slate-300 md:inline"
                  title={user.email ?? session.authEmail ?? undefined}
                >
                  {user.email ?? session.authEmail}
                </span>
              )}
            </>
          ) : (
            <Link
              href="/register"
              className="inline-flex min-h-[38px] items-center rounded-lg bg-[#00BFA6] px-4 py-1.5 font-semibold text-[#0B1426] transition-colors hover:bg-[#00A892] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
            >
              {session.needsAccountRelink ? "Relink Account" : "Complete Profile"}
            </Link>
          )}
          <AccountSwitchButton
            redirectUrl="/sign-in"
            label="Switch Account"
            variant="ghost"
            size="sm"
            className="text-slate-200 hover:bg-white/10 hover:text-white"
          />
          <AccountSwitchButton
            redirectUrl="/"
            label="Sign Out"
            variant="ghost"
            size="sm"
            className="text-slate-300 hover:bg-white/10 hover:text-white"
          />
        </>
      )}
    </nav>
  );
}

export function Navbar() {
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0B1426]/95 text-white backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-lg font-display text-lg font-extrabold tracking-tight text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#00BFA6] to-[#38BDF8] text-[#0B1426] shadow-sm">
              <Plane className="h-4 w-4 -rotate-45" aria-hidden="true" />
            </span>
            <span>AeroPool</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[11px] font-semibold text-[#38BDF8]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#00BFA6]" aria-hidden="true" />
            {webEnv.defaultAirportCode}
          </span>
        </div>

        <Suspense fallback={<div className="h-9 w-36 rounded-lg bg-white/5" />}>
          <NavbarAuthControls />
        </Suspense>
      </div>
    </header>
  );
}

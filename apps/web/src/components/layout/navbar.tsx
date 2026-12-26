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
    <nav aria-label="Primary navigation" className="flex items-center gap-1.5 text-sm sm:gap-2">
      {!session.isSignedIn ? (
        <>
          <Link
            href="/sign-in"
            className="inline-flex min-h-[36px] items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 hover:text-white sm:px-3.5 sm:text-sm"
          >
            Sign In
          </Link>
          <Link
            href="/sign-up"
            className="inline-flex min-h-[36px] items-center rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0F766E] sm:px-4 sm:text-sm"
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
                className="inline-flex min-h-[36px] items-center rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/10 sm:px-3 sm:text-sm"
              >
                Dashboard
              </Link>
              <span className="hidden rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-300 sm:inline-flex">
                {user.role}
              </span>
              {(user.email ?? session.authEmail) && (
                <span
                  className="hidden max-w-[180px] truncate text-xs text-slate-300 lg:inline"
                  title={user.email ?? session.authEmail ?? undefined}
                >
                  {user.email ?? session.authEmail}
                </span>
              )}
            </>
          ) : (
            <Link
              href="/register"
              className="inline-flex min-h-[36px] items-center rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0F766E]"
            >
              {session.needsAccountRelink ? "Relink" : "Complete Profile"}
            </Link>
          )}
          <AccountSwitchButton
            redirectUrl="/sign-in"
            label="Switch"
            variant="ghost"
            size="sm"
            className="px-2 text-xs text-slate-200 hover:bg-white/10 hover:text-white sm:px-3"
          />
          <AccountSwitchButton
            redirectUrl="/"
            label="Sign Out"
            variant="ghost"
            size="sm"
            className="px-2 text-xs text-slate-300 hover:bg-white/10 hover:text-white sm:px-3"
          />
        </>
      )}
    </nav>
  );
}

export function Navbar() {
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0B1426] text-white">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            href="/"
            className="flex items-center gap-2 rounded-lg font-display text-base font-extrabold tracking-tight text-white sm:text-lg"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0D9488] text-white">
              <Plane className="h-3.5 w-3.5 -rotate-45" aria-hidden="true" />
            </span>
            <span>AeroPool</span>
          </Link>
          <span className="hidden items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-slate-200 sm:inline-flex">
            {webEnv.defaultAirportCode}
          </span>
        </div>

        <Suspense fallback={<div className="h-8 w-28 rounded-lg bg-white/5" />}>
          <NavbarAuthControls />
        </Suspense>
      </div>
    </header>
  );
}

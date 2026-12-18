import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { Plane } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { webEnv } from "@/lib/env";
import { getDashboardPathForRole } from "@/lib/route-guard";
import { getServerSession } from "@/lib/server-auth";

async function NavbarAuthControls() {
  const session = await getServerSession();
  const user = session.user;

  return (
    <nav className="flex flex-wrap items-center gap-2 text-sm">
      <Show when="signed-out">
        <SignInButton mode="modal">
          <button
            type="button"
            className="rounded-md px-3 py-1.5 font-medium text-foreground hover:bg-secondary"
          >
            Sign In
          </button>
        </SignInButton>
        <SignUpButton mode="modal">
          <button
            type="button"
            className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:opacity-90"
          >
            Sign Up
          </button>
        </SignUpButton>
      </Show>

      <Show when="signed-in">
        {user ? (
          <>
            <Link
              href={getDashboardPathForRole(user.role)}
              className="rounded-md px-3 py-1.5 font-medium text-foreground hover:bg-secondary"
            >
              Dashboard
            </Link>
            <Badge variant="outline">{user.role}</Badge>
          </>
        ) : (
          <Link
            href="/register"
            className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:opacity-90"
          >
            Complete Profile
          </Link>
        )}
        <UserButton />
      </Show>
    </nav>
  );
}

export function Navbar() {
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2 font-semibold text-foreground">
            <Plane className="h-5 w-5 text-primary" />
            <span>AeroPool</span>
          </Link>
          <Badge variant="secondary">{webEnv.defaultAirportCode}</Badge>
        </div>

        <Suspense fallback={<div className="h-8 w-32" />}>
          <NavbarAuthControls />
        </Suspense>
      </div>
    </header>
  );
}

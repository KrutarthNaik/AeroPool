"use client";

import type { AuthUserDto } from "@aeropool/shared";
import { LogOut, Plane } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { webEnv } from "@/lib/env";
import { getDashboardPathForRole } from "@/lib/route-guard";

interface NavbarProps {
  user: AuthUserDto | null;
}

export function Navbar({ user }: NavbarProps) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    setSigningOut(true);
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } finally {
      setSigningOut(false);
      router.push("/login");
      router.refresh();
    }
  }

  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2 font-semibold text-foreground">
            <Plane className="h-5 w-5 text-primary" />
            <span>AeroPool</span>
          </Link>
          <Badge variant="secondary">{webEnv.defaultAirportCode}</Badge>
          {webEnv.appMode === "mock" && (
            <Badge variant="outline">MOCK AUTH</Badge>
          )}
        </div>

        <nav className="flex flex-wrap items-center gap-2 text-sm">
          {user ? (
            <>
              <Link
                href={getDashboardPathForRole(user.role)}
                className="rounded-md px-3 py-1.5 font-medium text-foreground hover:bg-secondary"
              >
                Dashboard
              </Link>
              <Badge variant="outline">{user.role}</Badge>
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {user.phone}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={handleLogout}
                disabled={signingOut}
              >
                <LogOut className="mr-1.5 h-3.5 w-3.5" />
                {signingOut ? "Signing out..." : "Logout"}
              </Button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-md px-3 py-1.5 font-medium text-foreground hover:bg-secondary"
              >
                Sign In
              </Link>
              <Link
                href="/register"
                className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:opacity-90"
              >
                Register
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

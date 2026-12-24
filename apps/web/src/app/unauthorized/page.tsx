import type { AccountRole } from "@aeropool/shared";
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AccountSwitchButton } from "@/components/auth/account-switch-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDashboardPathForRole } from "@/lib/route-guard";
import { getServerSession } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

const VALID_ROLES = new Set<string>(["PASSENGER", "DRIVER", "ADMIN"]);

async function UnauthorizedContent({ requiredRaw }: { requiredRaw?: string }) {
  const session = await getServerSession();
  const requiredRole =
    requiredRaw && VALID_ROLES.has(requiredRaw.toUpperCase())
      ? (requiredRaw.toUpperCase() as AccountRole)
      : null;

  const homeHref = session.user ? getDashboardPathForRole(session.user.role) : "/sign-in";
  const targetPortal = requiredRole ? getDashboardPathForRole(requiredRole) : "/register";
  const switchSignInUrl = `/sign-in?next=${encodeURIComponent(targetPortal)}`;

  return (
    <Card className="border-slate-200 bg-white shadow-aero-md">
      <CardHeader className="text-center">
        <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" />
        </div>
        <CardTitle>Access Denied (403)</CardTitle>
        <CardDescription>
          {requiredRole
            ? `This portal requires an authorized ${requiredRole} account.`
            : "Your account role does not have permission to view that portal."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-center text-sm text-muted-foreground">
        {session.user && (
          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span>Signed in as</span>
              <strong className="text-[#0B1426]">
                {session.user.email ?? session.user.phone ?? session.user.id}
              </strong>
              <Badge variant="sky">{session.user.role}</Badge>
            </div>
            <p className="text-slate-600">
              Each AeroPool account holds one server-verified role. Existing sessions are never
              silently elevated or switched between portals.
            </p>
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          <AccountSwitchButton
            redirectUrl={switchSignInUrl}
            label={
              requiredRole
                ? `Switch Account & Sign In as ${requiredRole}`
                : "Sign Out & Switch Account"
            }
            variant="teal"
            size="lg"
            className="w-full"
          />

          <Link
            href={homeHref}
            className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#0B1426] px-5 text-xs font-semibold text-white hover:bg-[#14233F]"
          >
            {session.user
              ? `Go to ${session.user.role} Dashboard`
              : "Go to Sign In"}
          </Link>

          {requiredRole === "DRIVER" && (
            <AccountSwitchButton
              redirectUrl="/sign-up?next=%2Fregister%3Frole%3Ddriver"
              label="Sign Out & Register as Partner Driver"
              variant="outline"
              className="w-full"
            />
          )}

          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {session.isSignedIn && (
              <AccountSwitchButton redirectUrl="/" label="Sign Out" variant="ghost" size="sm" />
            )}
            <Link
              href="/"
              className="inline-flex min-h-[36px] items-center rounded-lg px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-[#0B1426]"
            >
              Home
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default async function UnauthorizedPage({
  searchParams,
}: {
  searchParams: Promise<{ required?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Checking access...</p>}>
        <UnauthorizedContent requiredRaw={params.required} />
      </Suspense>
    </main>
  );
}

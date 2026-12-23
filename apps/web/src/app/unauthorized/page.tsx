import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDashboardPathForRole } from "@/lib/route-guard";
import { getServerSession } from "@/lib/server-auth";

async function UnauthorizedContent() {
  const session = await getServerSession();
  const homeHref = session.user ? getDashboardPathForRole(session.user.role) : "/sign-in";

  return (
    <Card>
      <CardHeader className="text-center">
        <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" />
        </div>
        <CardTitle>Access Denied (403)</CardTitle>
        <CardDescription>
          Your account role does not have permission to view that portal.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-center text-sm text-muted-foreground">
        {session.user && (
          <p>
            Signed in as{" "}
            <strong className="text-[#0B192C]">
              {session.user.email ?? session.user.phone ?? session.user.id}
            </strong>{" "}
            ({session.user.role}).
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-3">
          <Link
            href={homeHref}
            className="inline-flex min-h-[42px] items-center rounded-lg bg-[#0B192C] px-5 text-xs font-semibold text-white hover:bg-[#142B47]"
          >
            Go to Permitted Dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-[42px] items-center rounded-lg border border-slate-300 bg-white px-5 text-xs font-semibold text-[#0B192C] hover:bg-slate-50"
          >
            Home
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

export default function UnauthorizedPage() {
  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Checking access...</p>}>
        <UnauthorizedContent />
      </Suspense>
    </main>
  );
}

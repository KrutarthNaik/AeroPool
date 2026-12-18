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
      <CardHeader>
        <CardTitle>Access Denied (403)</CardTitle>
        <CardDescription>
          Your account role does not have permission to view that portal.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm text-muted-foreground">
        {session.user && (
          <p>
            Signed in as{" "}
            <strong className="text-foreground">
              {session.user.email ?? session.user.phone ?? session.user.id}
            </strong>{" "}
            ({session.user.role}).
          </p>
        )}
        <div className="flex gap-3">
          <Link
            href={homeHref}
            className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground"
          >
            Go to Permitted Dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex h-9 items-center rounded-md border border-border px-4 text-xs font-medium text-foreground"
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

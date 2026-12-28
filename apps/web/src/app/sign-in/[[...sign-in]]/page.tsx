import { AlertCircle, CheckCircle2, PlaneLanding, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AccountSwitchButton } from "@/components/auth/account-switch-button";
import { RetryProfileButton } from "@/components/auth/retry-profile-button";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getActiveSessionPresentation, sanitizeInternalRedirect } from "@/lib/route-guard";
import { getServerSession } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

async function SignInCardContent({
  safeNext,
  postAuthUrl,
  initialError,
}: {
  safeNext: string;
  postAuthUrl: string;
  initialError?: string;
}) {
  const session = await getServerSession();

  if (session.isSignedIn) {
    const presentation = getActiveSessionPresentation({
      statusCode: session.statusCode,
      errorCode: session.errorCode,
      userRole: session.user?.role ?? null,
      needsRegistration: session.needsRegistration,
      needsAccountRelink: session.needsAccountRelink,
      mode: "sign-in",
    });
    const switchTarget = safeNext
      ? `/sign-in?next=${encodeURIComponent(safeNext)}`
      : "/sign-in";
    const alertText = presentation.alertMessage ?? initialError ?? null;

    return (
      <Card className="w-full max-w-md border-slate-200 bg-white shadow-aero-md">
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{presentation.title}</CardTitle>
            <Badge variant={presentation.badgeVariant}>{presentation.badgeLabel}</Badge>
          </div>
          <CardDescription>
            You are already signed in as{" "}
            <strong className="text-[#0B1426]">
              {session.user?.email ?? session.authEmail ?? "your active Supabase account"}
            </strong>
            . {presentation.description}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          {alertText && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{alertText}</span>
            </div>
          )}
          {presentation.canRetry && (
            <RetryProfileButton retryHref={postAuthUrl} className="w-full" />
          )}
          {presentation.primaryAction && (
            <Link
              href={presentation.primaryAction.href}
              className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#0B1426] px-4 text-sm font-semibold text-white hover:bg-[#14233F]"
            >
              {presentation.primaryAction.label}
            </Link>
          )}
          <AccountSwitchButton
            redirectUrl={switchTarget}
            label="Sign Out & Switch Account"
            variant="teal"
            size="lg"
            className="w-full"
          />
          <AccountSwitchButton
            redirectUrl="/"
            label="Sign Out"
            variant="outline"
            className="w-full"
          />
        </CardContent>
      </Card>
    );
  }

  return <SignInForm postAuthUrl={postAuthUrl} safeNext={safeNext} initialError={initialError} />;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; redirect_url?: string; error?: string }>;
}) {
  const params = await searchParams;
  const safeNext = sanitizeInternalRedirect(params.next ?? params.redirect_url, "");
  const postAuthUrl = safeNext
    ? `/auth/redirect?next=${encodeURIComponent(safeNext)}`
    : "/auth/redirect";

  return (
    <main className="mx-auto grid min-h-[calc(100vh-65px)] max-w-5xl items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-2 lg:px-8">
      <section className="aero-hero-bg hidden flex-col justify-between rounded-3xl border border-slate-800 p-8 text-white shadow-aero-md lg:flex">
        <div className="space-y-4">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#38BDF8]/15 px-3 py-1 text-xs font-semibold text-[#38BDF8]">
            <PlaneLanding className="h-3.5 w-3.5" aria-hidden="true" />
            BOM Airport Shared Mobility
          </span>
          <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight">
            Welcome back to AeroPool
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            Manage your flight-aware shared airport rides, track verified partner cabs in real
            time, and review transparent fare splits.
          </p>
        </div>
        <ul className="mt-8 space-y-3 text-xs text-slate-200">
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#00BFA6]" aria-hidden="true" />
            Server-verified Supabase Auth with PostgreSQL role-based access
          </li>
          <li className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
            Individual 4-digit boarding OTP for every passenger
          </li>
        </ul>
      </section>
      <div className="flex justify-center">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading sign-in...</p>}>
          <SignInCardContent
            safeNext={safeNext}
            postAuthUrl={postAuthUrl}
            initialError={params.error}
          />
        </Suspense>
      </div>
    </main>
  );
}

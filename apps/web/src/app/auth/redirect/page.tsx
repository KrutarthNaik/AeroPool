import { redirect } from "next/navigation";
import { resolvePostAuthRedirect } from "@/lib/route-guard";
import { getServerSession } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function PostAuthRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; redirect_url?: string }>;
}) {
  const [session, params] = await Promise.all([getServerSession(), searchParams]);
  const target = resolvePostAuthRedirect({
    isSignedIn: session.isSignedIn,
    meStatusCode: session.statusCode,
    meErrorCode: session.errorCode,
    needsRegistration: session.needsRegistration,
    needsAccountRelink: session.needsAccountRelink,
    userRole: session.user?.role,
    requestedNext: params.next ?? params.redirect_url ?? null,
  });
  redirect(target);
}

import { redirect } from "next/navigation";
import { sanitizeInternalRedirect } from "@/lib/route-guard";

export default async function LoginRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; redirect_url?: string }>;
}) {
  const params = await searchParams;
  const target = params.next ?? params.redirect_url;
  if (target) {
    const safeNext = sanitizeInternalRedirect(target, "");
    if (safeNext) {
      redirect(`/sign-in?next=${encodeURIComponent(safeNext)}`);
    }
  }
  redirect("/sign-in");
}

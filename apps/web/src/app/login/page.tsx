import { redirect } from "next/navigation";
import { sanitizeInternalRedirect } from "@/lib/route-guard";

export default async function LoginRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect_url?: string }>;
}) {
  const params = await searchParams;
  if (params.redirect_url) {
    const safeRedirect = sanitizeInternalRedirect(params.redirect_url, "/register");
    redirect(`/sign-in?redirect_url=${encodeURIComponent(safeRedirect)}`);
  }
  redirect("/sign-in");
}

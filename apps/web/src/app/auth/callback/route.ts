import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { sanitizeInternalRedirect } from "@/lib/route-guard";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const rawNext = searchParams.get("next") ?? searchParams.get("redirect_url");
  const safeNext = sanitizeInternalRedirect(rawNext, "");

  const destinationPath =
    type === "recovery" || safeNext === "/reset-password"
      ? "/reset-password"
      : safeNext
        ? `/auth/redirect?next=${encodeURIComponent(safeNext)}`
        : "/auth/redirect";

  const supabase = await createSupabaseServerClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const response = NextResponse.redirect(`${origin}${destinationPath}`);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    if (!error) {
      const response = NextResponse.redirect(`${origin}${destinationPath}`);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
  }

  const errorUrl = `${origin}/sign-in?error=${encodeURIComponent("Authentication callback failed or expired. Please try again.")}`;
  const response = NextResponse.redirect(errorUrl);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

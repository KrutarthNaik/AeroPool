import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import {
  classifyAuthCallbackError,
  resolveCallbackDestination,
  resolveCallbackOrigin,
} from "@/lib/auth-callback";
import { webEnv } from "@/lib/env";
import { sanitizeInternalRedirect } from "@/lib/route-guard";

export const dynamic = "force-dynamic";

type PendingCookie = {
  name: string;
  value: string;
  options?: CookieOptions;
};

function redirectWithCookies(url: string, cookiesToApply: PendingCookie[]): NextResponse {
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "private, no-store");
  for (const { name, value, options } of cookiesToApply) {
    response.cookies.set(name, value, options);
  }
  return response;
}

function buildSignInErrorUrl(origin: string, code: string, message: string): string {
  return `${origin}/sign-in?error_code=${encodeURIComponent(code)}&error=${encodeURIComponent(message)}`;
}

function logDevDiagnostic(details: {
  reasonCode: string;
  providerError?: string | null;
  supabaseErrorCode?: string | null;
  supabaseStatus?: number | null;
  hasCode: boolean;
  hasVerifierCookie: boolean;
}): void {
  if (process.env.NODE_ENV === "production") return;
  console.warn("[auth/callback]", details);
}

export async function GET(request: NextRequest) {
  const isDev = process.env.NODE_ENV !== "production";
  const origin = resolveCallbackOrigin(request, isDev);
  const { searchParams } = new URL(request.url);

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const providerError = searchParams.get("error");
  const providerErrorCode = searchParams.get("error_code");
  const providerDescription = searchParams.get("error_description");
  const rawNext = searchParams.get("next") ?? searchParams.get("redirect_url");
  const safeNext = sanitizeInternalRedirect(rawNext, "");
  const destinationPath = resolveCallbackDestination({ type, safeNext });

  const hasVerifierCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.includes("code-verifier"));
  const cookiesToApply: PendingCookie[] = [];

  if (providerError) {
    const classified = classifyAuthCallbackError({
      providerError,
      providerDescription,
      errorCode: providerErrorCode,
      hasCode: Boolean(code),
      hasVerifierCookie,
    });
    logDevDiagnostic({
      reasonCode: classified.code,
      providerError,
      supabaseErrorCode: providerErrorCode,
      hasCode: Boolean(code),
      hasVerifierCookie,
    });
    return redirectWithCookies(
      buildSignInErrorUrl(origin, classified.code, classified.userMessage),
      cookiesToApply,
    );
  }

  if (!webEnv.supabaseUrl || !webEnv.supabasePublishableKey) {
    logDevDiagnostic({
      reasonCode: "supabase_config_error",
      hasCode: Boolean(code),
      hasVerifierCookie,
    });
    return redirectWithCookies(
      buildSignInErrorUrl(
        origin,
        "supabase_config_error",
        "Supabase Auth environment variables are missing. Please check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
      ),
      cookiesToApply,
    );
  }

  const supabase = createServerClient(webEnv.supabaseUrl, webEnv.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const cookie of cookiesToSet) {
          cookiesToApply.push(cookie);
        }
      },
    },
  });

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return redirectWithCookies(`${origin}${destinationPath}`, cookiesToApply);
    }

    // Duplicate-exchange safeguard: if a browser double-hit /auth/callback?code=...
    // and the first request already persisted a valid session, continue seamlessly.
    const { data: existingUser } = await supabase.auth
      .getUser()
      .catch(() => ({ data: { user: null } }));
    if (existingUser?.user) {
      return redirectWithCookies(`${origin}${destinationPath}`, cookiesToApply);
    }

    const classified = classifyAuthCallbackError({
      errorCode: error.code,
      errorMessage: error.message,
      errorStatus: error.status,
      hasCode: true,
      hasVerifierCookie,
    });
    logDevDiagnostic({
      reasonCode: classified.code,
      supabaseErrorCode: error.code ?? null,
      supabaseStatus: error.status ?? null,
      hasCode: true,
      hasVerifierCookie,
    });
    return redirectWithCookies(
      buildSignInErrorUrl(origin, classified.code, classified.userMessage),
      cookiesToApply,
    );
  }

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    if (!error) {
      return redirectWithCookies(`${origin}${destinationPath}`, cookiesToApply);
    }

    const classified = classifyAuthCallbackError({
      errorCode: error.code,
      errorMessage: error.message,
      errorStatus: error.status,
      hasCode: false,
      hasVerifierCookie,
    });
    logDevDiagnostic({
      reasonCode: classified.code,
      supabaseErrorCode: error.code ?? null,
      supabaseStatus: error.status ?? null,
      hasCode: false,
      hasVerifierCookie,
    });
    return redirectWithCookies(
      buildSignInErrorUrl(origin, classified.code, classified.userMessage),
      cookiesToApply,
    );
  }

  // If the user already has a valid session and hit /auth/callback without a code, forward safely.
  const { data: existingUser } = await supabase.auth
    .getUser()
    .catch(() => ({ data: { user: null } }));
  if (existingUser?.user) {
    return redirectWithCookies(`${origin}${destinationPath}`, cookiesToApply);
  }

  const classified = classifyAuthCallbackError({
    hasCode: false,
    hasVerifierCookie,
  });
  logDevDiagnostic({
    reasonCode: classified.code,
    hasCode: false,
    hasVerifierCookie,
  });
  return redirectWithCookies(
    buildSignInErrorUrl(origin, classified.code, classified.userMessage),
    cookiesToApply,
  );
}

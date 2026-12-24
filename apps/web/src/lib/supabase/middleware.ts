import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { webEnv } from "@/lib/env";

/**
 * Refreshes expiring Supabase Auth cookies on incoming requests and marks
 * responses carrying refreshed auth cookies with private, no-store caching.
 */
export async function updateSupabaseSession(request: NextRequest): Promise<NextResponse> {
  // Never mutate cookies or run getUser() while the OAuth PKCE callback route exchanges its code.
  if (request.nextUrl.pathname === "/auth/callback") {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  if (!webEnv.supabaseUrl || !webEnv.supabasePublishableKey) {
    return supabaseResponse;
  }

  let cookiesUpdated = false;

  const supabase = createServerClient(webEnv.supabaseUrl, webEnv.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesUpdated = true;
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        supabaseResponse = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, options);
        }
        supabaseResponse.headers.set("Cache-Control", "private, no-store");
      },
    },
  });

  // Always call getUser() (never getSession()) so Supabase validates the JWT server-side.
  await supabase.auth.getUser().catch(() => undefined);

  if (cookiesUpdated) {
    supabaseResponse.headers.set("Cache-Control", "private, no-store");
  }

  return supabaseResponse;
}

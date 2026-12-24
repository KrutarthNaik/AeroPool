import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { webEnv } from "@/lib/env";

/**
 * Creates a per-request Supabase server client. Never cache this client at
 * module scope so sessions cannot leak across requests.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  return createServerClient(webEnv.supabaseUrl, webEnv.supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component where cookie mutation is disallowed;
          // Next.js middleware handles refreshing cookies on responses.
        }
      },
    },
  });
}

import { createBrowserClient } from "@supabase/ssr";
import { webEnv } from "@/lib/env";

/**
 * Creates a Supabase browser client using cookie-backed PKCE session storage
 * compatible with Next.js App Router SSR.
 */
export function createSupabaseBrowserClient() {
  if (!webEnv.supabaseUrl || !webEnv.supabasePublishableKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY environment variables.",
    );
  }
  return createBrowserClient(webEnv.supabaseUrl, webEnv.supabasePublishableKey);
}

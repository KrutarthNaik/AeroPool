"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { resetClientAuthState } from "@/lib/auth-session-cleanup";

/**
 * Watches Clerk auth identity changes (including sign-outs via Clerk's <UserButton />)
 * so stale client sockets, GPS streams, OneSignal aliases, and Next.js RSC caches are
 * cleared whenever the active user ID changes.
 */
export function AuthSessionWatcher() {
  const { isLoaded, userId } = useAuth();
  const router = useRouter();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isLoaded) return;
    const nextUserId = userId ?? null;
    if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== nextUserId) {
      resetClientAuthState();
      router.refresh();
    }
    prevUserIdRef.current = nextUserId;
  }, [isLoaded, userId, router]);

  return null;
}

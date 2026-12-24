"use client";

import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { resetClientAuthState } from "@/lib/auth-session-cleanup";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export interface SupabaseAuthContextValue {
  isLoaded: boolean;
  isSignedIn: boolean;
  user: User | null;
  userId: string | null;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
}

const SupabaseAuthContext = createContext<SupabaseAuthContextValue | null>(null);

export function SupabaseAuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [supabase] = useState(() => {
    try {
      return createSupabaseBrowserClient();
    } catch {
      return null;
    }
  });

  const [isLoaded, setIsLoaded] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) {
      setIsLoaded(true);
      return;
    }

    let active = true;

    async function hydrate() {
      const { data, error } = await supabase!.auth.getUser().catch(() => ({
        data: { user: null },
        error: new Error("auth_unavailable"),
      }));
      if (!active) return;
      const verifiedUser = error ? null : data.user ?? null;
      prevUserIdRef.current = verifiedUser?.id ?? null;
      setUser(verifiedUser);
      setIsLoaded(true);
    }

    void hydrate();

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const nextUser = session?.user ?? null;
      const nextUserId = nextUser?.id ?? null;

      if (event === "SIGNED_OUT") {
        resetClientAuthState();
        setUser(null);
        prevUserIdRef.current = null;
        setIsLoaded(true);
        router.refresh();
        return;
      }

      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== nextUserId) {
        resetClientAuthState();
        router.refresh();
      }
      prevUserIdRef.current = nextUserId;
      setUser(nextUser);
      setIsLoaded(true);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [supabase, router]);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (!supabase) return null;
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData?.session;
    if (!session?.access_token) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (session.expires_at && session.expires_at - nowSec < 60) {
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (error || !refreshed?.session?.access_token) {
        return null;
      }
      return refreshed.session.access_token;
    }

    return session.access_token;
  }, [supabase]);

  const signOut = useCallback(async (): Promise<void> => {
    resetClientAuthState();
    if (supabase) {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    }
    setUser(null);
    prevUserIdRef.current = null;
  }, [supabase]);

  const value = useMemo<SupabaseAuthContextValue>(
    () => ({
      isLoaded,
      isSignedIn: Boolean(user),
      user,
      userId: user?.id ?? null,
      getToken,
      signOut,
    }),
    [isLoaded, user, getToken, signOut],
  );

  return (
    <SupabaseAuthContext.Provider value={value}>{children}</SupabaseAuthContext.Provider>
  );
}

export function useSupabaseAuth(): SupabaseAuthContextValue {
  const ctx = useContext(SupabaseAuthContext);
  if (!ctx) {
    throw new Error("useSupabaseAuth must be used inside <SupabaseAuthProvider>.");
  }
  return ctx;
}

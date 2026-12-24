"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { Button } from "@/components/ui/button";
import { resetClientAuthState } from "@/lib/auth-session-cleanup";

/**
 * Explicitly clears client state & sockets, signs out the active Supabase session,
 * and forces a hard navigation so stale sessions and Next.js RSC caches cannot
 * be reused when switching between Passenger, Driver, and Admin accounts.
 */
export function AccountSwitchButton({
  redirectUrl,
  label,
  variant = "outline",
  size = "default",
  className,
}: {
  redirectUrl: string;
  label: string;
  variant?: "default" | "teal" | "outline" | "ghost" | "destructive";
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  const { signOut } = useSupabaseAuth();
  const [busy, setBusy] = useState(false);

  async function handleSwitch() {
    setBusy(true);
    try {
      resetClientAuthState();
      await signOut().catch(() => undefined);
      window.location.assign(redirectUrl);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={busy}
      className={className}
      onClick={() => void handleSwitch()}
    >
      <LogOut className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
      {busy ? "Signing out..." : label}
    </Button>
  );
}

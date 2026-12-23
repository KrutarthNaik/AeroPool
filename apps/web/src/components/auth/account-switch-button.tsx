"use client";

import { useClerk } from "@clerk/nextjs";
import { LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Explicitly signs out the active Clerk session and redirects cleanly so
 * stale Passenger sessions cannot be silently reused for Driver or Admin logins.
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
  const { signOut } = useClerk();
  const [busy, setBusy] = useState(false);

  async function handleSwitch() {
    setBusy(true);
    try {
      await signOut({ redirectUrl });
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

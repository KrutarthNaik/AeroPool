"use client";

import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Re-runs server-side profile verification without signing out or clearing the
 * active Supabase session (useful during Render cold starts or transient DB wake-ups).
 */
export function RetryProfileButton({
  retryHref,
  label = "Retry Profile Verification",
  className,
}: {
  retryHref: string;
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  function handleRetry() {
    setBusy(true);
    window.location.assign(retryHref);
  }

  return (
    <Button
      type="button"
      variant="default"
      size="lg"
      disabled={busy}
      className={className}
      onClick={handleRetry}
    >
      <RefreshCw
        className={`mr-1.5 h-4 w-4 ${busy ? "animate-spin" : ""}`}
        aria-hidden="true"
      />
      {busy ? "Verifying profile..." : label}
    </Button>
  );
}

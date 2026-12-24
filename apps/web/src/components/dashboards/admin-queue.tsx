"use client";

import type { AdminVerificationQueueItem } from "@aeropool/shared";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { VerificationBadge } from "@/components/auth/verification-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";

export function AdminQueue({
  kind,
  items,
}: {
  kind: "passenger" | "driver";
  items: AdminVerificationQueueItem[];
}) {
  const router = useRouter();
  const { getToken } = useSupabaseAuth();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function review(
    profileId: string,
    status: "VERIFIED" | "REJECTED",
    rejectionReason?: string,
  ) {
    setError(null);
    setBusyId(profileId);
    try {
      const token = await getToken();
      await apiFetch(`/admin/verifications/${kind}/${profileId}`, {
        method: "PATCH",
        token,
        body: JSON.stringify({ status, rejectionReason }),
      });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review action failed.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No {kind} records in queue.</p>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.profileId}
              className="flex flex-col justify-between gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">
                    {item.fullName ?? "Unnamed"}
                  </span>
                  <VerificationBadge status={item.status} />
                  {item.isMockIdentity && <Badge variant="secondary">MOCK</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {item.email ?? item.phone ?? item.userId} • {item.summary}
                </p>
                {item.rejectionReason && (
                  <p className="text-xs text-red-700">Reason: {item.rejectionReason}</p>
                )}
              </div>

              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === item.profileId || item.isMockIdentity}
                  title={
                    item.isMockIdentity
                      ? "Mock identities cannot be marked verified"
                      : "Approve verification"
                  }
                  onClick={() => review(item.profileId, "VERIFIED")}
                >
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busyId === item.profileId}
                  onClick={() =>
                    review(
                      item.profileId,
                      "REJECTED",
                      "Document review failed administrator check.",
                    )
                  }
                >
                  Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

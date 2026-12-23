import type { VerificationStatus } from "@aeropool/shared";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";

const STATUS_META: Record<
  VerificationStatus,
  { variant: "emerald" | "warning" | "danger"; icon: React.ComponentType<{ className?: string }> }
> = {
  VERIFIED: { variant: "emerald", icon: CheckCircle2 },
  PENDING: { variant: "warning", icon: Clock },
  REJECTED: { variant: "danger", icon: XCircle },
};

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const { variant, icon: Icon } = STATUS_META[status];
  return (
    <Badge variant={variant}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {status}
    </Badge>
  );
}

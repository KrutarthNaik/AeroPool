import type { VerificationStatus } from "@aeropool/shared";
import { Badge } from "@/components/ui/badge";

const STATUS_STYLE: Record<VerificationStatus, string> = {
  PENDING: "border-amber-300 bg-amber-50 text-amber-800",
  VERIFIED: "border-emerald-300 bg-emerald-50 text-emerald-800",
  REJECTED: "border-red-300 bg-red-50 text-red-800",
};

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  return (
    <Badge variant="outline" className={STATUS_STYLE[status]}>
      {status}
    </Badge>
  );
}

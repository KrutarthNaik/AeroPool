import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[#0B1426] text-white",
        teal: "border-[#00BFA6]/30 bg-[#E6F9F6] text-[#007A6A]",
        emerald: "border-emerald-200 bg-emerald-50 text-[#15803D]",
        sky: "border-[#38BDF8]/40 bg-[#F0F9FF] text-[#0369A1]",
        warning: "border-amber-300 bg-amber-50 text-amber-800",
        danger: "border-rose-300 bg-rose-50 text-rose-800",
        secondary: "border-transparent bg-slate-100 text-[#475569]",
        outline: "border-slate-300 bg-white text-[#0B1426]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

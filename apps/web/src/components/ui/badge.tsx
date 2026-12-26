import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[#0B1426] text-white",
        teal: "border-teal-200 bg-teal-50 text-[#0F766E]",
        emerald: "border-emerald-200 bg-emerald-50 text-[#15803D]",
        sky: "border-sky-200 bg-sky-50 text-[#0369A1]",
        warning: "border-amber-200 bg-amber-50 text-[#B45309]",
        danger: "border-red-200 bg-red-50 text-[#B91C1C]",
        secondary: "border-transparent bg-slate-100 text-[#475569]",
        outline: "border-slate-200 bg-white text-[#334155]",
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

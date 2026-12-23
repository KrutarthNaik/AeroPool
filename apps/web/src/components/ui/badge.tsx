import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[#0B192C] text-white",
        teal: "border-[#0D9488]/25 bg-[#F0FDFA] text-[#0F766E]",
        sky: "border-[#38BDF8]/40 bg-[#F0F9FF] text-[#0369A1]",
        warning: "border-amber-300 bg-amber-50 text-amber-800",
        danger: "border-rose-300 bg-rose-50 text-rose-800",
        secondary: "border-transparent bg-slate-100 text-slate-700",
        outline: "border-slate-300 bg-white text-[#0B192C]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

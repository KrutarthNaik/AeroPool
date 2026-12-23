import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-sm font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.99]",
  {
    variants: {
      variant: {
        default: "bg-[#0B1426] text-white shadow-sm hover:bg-[#162642]",
        teal: "bg-[#00BFA6] text-[#0B1426] shadow-sm hover:bg-[#00A892]",
        emerald: "bg-[#16A34A] text-white shadow-sm hover:bg-[#15803D]",
        secondary: "bg-slate-100 text-[#0B1426] hover:bg-slate-200/80",
        outline:
          "border border-slate-300 bg-white text-[#0B1426] hover:border-slate-400 hover:bg-slate-50",
        ghost: "text-[#0B1426] hover:bg-slate-100",
        destructive: "bg-rose-600 text-white shadow-sm hover:bg-rose-700",
      },
      size: {
        default: "min-h-[42px] px-4 py-2",
        sm: "min-h-[36px] px-3 py-1.5 text-xs",
        lg: "min-h-[46px] px-6 py-2.5 text-sm",
        xl: "min-h-[52px] px-6 py-3 text-base",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
  ),
);
Button.displayName = "Button";

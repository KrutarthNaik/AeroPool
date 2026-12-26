import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-[#0B1426] text-white shadow-sm hover:bg-[#162642]",
        teal: "bg-[#0D9488] text-white shadow-sm hover:bg-[#0F766E]",
        emerald: "bg-[#15803D] text-white shadow-sm hover:bg-[#166534]",
        secondary: "bg-slate-100 text-[#0F172A] hover:bg-slate-200/80",
        outline:
          "border border-slate-300 bg-white text-[#0F172A] hover:border-slate-400 hover:bg-slate-50",
        ghost: "text-[#0F172A] hover:bg-slate-100",
        destructive: "bg-[#DC2626] text-white shadow-sm hover:bg-[#B91C1C]",
      },
      size: {
        default: "min-h-[42px] px-4 py-2",
        sm: "min-h-[36px] px-3 py-1.5 text-xs",
        lg: "min-h-[46px] px-5 py-2.5 text-sm",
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

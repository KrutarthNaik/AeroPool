import type { ClerkProvider } from "@clerk/nextjs";
import type { ComponentProps } from "react";

type ClerkAppearance = NonNullable<ComponentProps<typeof ClerkProvider>["appearance"]>;

/**
 * Clerk Core 3 appearance aligned to the AeroPool v2 design system:
 * Midnight Navy (#0B1426), Aero Teal (#00BFA6), Electric Blue (#38BDF8),
 * Cloud White (#F8FAFC), Slate Grey (#64748B).
 */
export const clerkAppearance: ClerkAppearance = {
  variables: {
    colorPrimary: "#0B1426",
    colorPrimaryForeground: "#F8FAFC",
    colorBackground: "#FFFFFF",
    colorForeground: "#0B1426",
    colorMuted: "#F1F5F9",
    colorMutedForeground: "#64748B",
    colorNeutral: "#0B1426",
    colorInput: "#FFFFFF",
    colorInputForeground: "#0B1426",
    colorBorder: "#CBD5E1",
    colorRing: "rgba(0, 191, 166, 0.3)",
    colorDanger: "#BE123C",
    colorModalBackdrop: "rgba(11, 20, 38, 0.72)",
    borderRadius: "0.75rem",
    fontFamily: "Inter, system-ui, sans-serif",
  },
  options: {
    socialButtonsPlacement: "top",
    socialButtonsVariant: "blockButton",
  },
  elements: {
    modalBackdrop: "z-50 backdrop-blur-sm",
    cardBox: "bg-white shadow-2xl border border-slate-200 rounded-2xl",
    card: "bg-white",
    headerTitle: "font-display text-[#0B1426] font-bold tracking-tight",
    headerSubtitle: "text-[#64748B]",
    formButtonPrimary:
      "bg-[#0B1426] hover:bg-[#162642] text-white shadow-sm font-semibold min-h-[44px] rounded-lg transition-colors",
    socialButtonsBlockButton:
      "border border-slate-300 bg-white hover:bg-slate-50 text-[#0B1426] font-medium min-h-[44px] rounded-lg",
    formFieldInput:
      "border border-slate-300 bg-white text-[#0B1426] min-h-[44px] rounded-lg focus:border-[#00BFA6] focus:ring-2 focus:ring-[#00BFA6]/25",
    footerActionLink: "text-[#00897B] hover:text-[#00695C] font-semibold",
  },
};

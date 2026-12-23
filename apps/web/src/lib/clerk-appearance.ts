import type { ClerkProvider } from "@clerk/nextjs";
import type { ComponentProps } from "react";

type ClerkAppearance = NonNullable<ComponentProps<typeof ClerkProvider>["appearance"]>;

/**
 * Clerk Core 3 appearance aligned to the AeroPool design system:
 * Midnight Navy (#0B192C), Aero Teal (#0D9488), Sky Blue (#38BDF8), Cloud White (#F8FAFC).
 */
export const clerkAppearance: ClerkAppearance = {
  variables: {
    colorPrimary: "#0B192C",
    colorPrimaryForeground: "#F8FAFC",
    colorBackground: "#FFFFFF",
    colorForeground: "#0B192C",
    colorMuted: "#F1F5F9",
    colorMutedForeground: "#526071",
    colorNeutral: "#0B192C",
    colorInput: "#FFFFFF",
    colorInputForeground: "#0B192C",
    colorBorder: "#CBD5E1",
    colorRing: "rgba(13, 148, 136, 0.3)",
    colorDanger: "#BE123C",
    colorModalBackdrop: "rgba(11, 25, 44, 0.68)",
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
    headerTitle: "font-display text-[#0B192C] font-bold tracking-tight",
    headerSubtitle: "text-slate-600",
    formButtonPrimary:
      "bg-[#0B192C] hover:bg-[#142B47] text-white shadow-sm font-semibold min-h-[42px] rounded-lg transition-colors",
    socialButtonsBlockButton:
      "border border-slate-300 bg-white hover:bg-slate-50 text-[#0B192C] font-medium min-h-[42px] rounded-lg",
    formFieldInput:
      "border border-slate-300 bg-white text-[#0B192C] min-h-[42px] rounded-lg focus:border-[#0D9488] focus:ring-2 focus:ring-[#0D9488]/20",
    footerActionLink: "text-[#0D9488] hover:text-[#0F766E] font-semibold",
  },
};

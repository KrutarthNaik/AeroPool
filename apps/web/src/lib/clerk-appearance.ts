import type { ClerkProvider } from "@clerk/nextjs";
import type { ComponentProps } from "react";

type ClerkAppearance = NonNullable<ComponentProps<typeof ClerkProvider>["appearance"]>;

/**
 * Clerk Core 3 appearance configuration using concrete AeroPool navy-blue & white
 * CSS color values compatible with Tailwind CSS v3.
 */
export const clerkAppearance: ClerkAppearance = {
  variables: {
    colorPrimary: "#0c4a6e",
    colorPrimaryForeground: "#f8fafc",
    colorBackground: "#ffffff",
    colorForeground: "#0f172a",
    colorMuted: "#f1f5f9",
    colorMutedForeground: "#64748b",
    colorNeutral: "#0f172a",
    colorInput: "#ffffff",
    colorInputForeground: "#0f172a",
    colorBorder: "#cbd5e1",
    colorRing: "rgba(12, 74, 110, 0.25)",
    colorDanger: "#dc2626",
    colorModalBackdrop: "rgba(15, 23, 42, 0.6)",
    borderRadius: "0.75rem",
  },
  options: {
    socialButtonsPlacement: "top",
    socialButtonsVariant: "blockButton",
  },
  elements: {
    modalBackdrop: "z-50 backdrop-blur-sm",
    cardBox: "bg-white shadow-xl border border-slate-200 rounded-xl",
    card: "bg-white",
    formButtonPrimary: "bg-[#0c4a6e] hover:bg-[#075985] text-white shadow-sm",
    socialButtonsBlockButton: "border border-slate-300 bg-white hover:bg-slate-50 text-slate-900",
    formFieldInput: "border border-slate-300 bg-white text-slate-900",
  },
};

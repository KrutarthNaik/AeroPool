import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { SupabaseAuthProvider } from "@/components/auth/supabase-auth-provider";
import { Navbar } from "@/components/layout/navbar";
import { OneSignalManager } from "@/components/pwa/onesignal-manager";
import { PwaManager } from "@/components/pwa/pwa-manager";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const display = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AeroPool | Flight-Aware Airport Ride Sharing (BOM)",
  description:
    "Connect verified passengers along compatible routes from Mumbai Airport (BOM) in shared premium cabs. Pay after drop-off via UPI or cash.",
  applicationName: "AeroPool",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "AeroPool",
  },
};

export const viewport: Viewport = {
  themeColor: "#0B1426",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${display.variable}`}>
      <body className="min-h-screen bg-background font-sans text-foreground selection:bg-teal-100 selection:text-[#0B1426]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-[#0B1426] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
        >
          Skip to main content
        </a>
        <SupabaseAuthProvider>
          <Navbar />
          <PwaManager />
          <OneSignalManager />
          <div id="main-content">{children}</div>
        </SupabaseAuthProvider>
      </body>
    </html>
  );
}

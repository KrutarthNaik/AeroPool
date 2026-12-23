import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata, Viewport } from "next";
import { AuthSessionWatcher } from "@/components/auth/auth-session-watcher";
import { Navbar } from "@/components/layout/navbar";
import { OneSignalManager } from "@/components/pwa/onesignal-manager";
import { PwaManager } from "@/components/pwa/pwa-manager";
import { clerkAppearance } from "@/lib/clerk-appearance";
import "./globals.css";

export const metadata: Metadata = {
  title: "AeroPool | Flight-Aware Airport Ride Sharing (BOM)",
  description:
    "Connect verified passengers along compatible routes from Mumbai Airport (BOM) in shared premium cabs.",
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
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Manrope:wght@600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground selection:bg-[#38BDF8]/30 selection:text-[#0B1426]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-[#0B1426] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
        >
          Skip to main content
        </a>
        <ClerkProvider appearance={clerkAppearance} afterSignOutUrl="/sign-in">
          <AuthSessionWatcher />
          <Navbar />
          <PwaManager />
          <OneSignalManager />
          <div id="main-content">{children}</div>
        </ClerkProvider>
      </body>
    </html>
  );
}

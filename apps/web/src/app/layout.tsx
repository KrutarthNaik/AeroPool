import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata, Viewport } from "next";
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
  themeColor: "#0c4a6e",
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
      <body className="min-h-screen font-sans">
        <ClerkProvider appearance={clerkAppearance}>
          <Navbar />
          <PwaManager />
          <OneSignalManager />
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}

import type { Metadata, Viewport } from "next";
import { Navbar } from "@/components/layout/navbar";
import { getServerSession } from "@/lib/server-auth";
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

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getServerSession();

  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <Navbar user={session.user} />
        {children}
      </body>
    </html>
  );
}

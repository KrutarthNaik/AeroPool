import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "AeroPool — Airport Ride Sharing",
    short_name: "AeroPool",
    description:
      "Flight-aware shared premium airport cab platform starting at Mumbai Airport (BOM).",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#0B192C",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}

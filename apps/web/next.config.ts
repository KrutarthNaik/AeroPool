import path from "node:path";
import type { NextConfig } from "next";

const apiInternalOrigin = (process.env.API_INTERNAL_ORIGIN ?? "http://localhost:4000").replace(
  /\/+$/,
  "",
);
const monorepoRoot =
  path.basename(process.cwd()) === "web"
    ? path.resolve(process.cwd(), "../..")
    : process.cwd();

const nextConfig: NextConfig = {
  outputFileTracingRoot: monorepoRoot,
  transpilePackages: ["@aeropool/shared"],
  serverExternalPackages: ["zod"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiInternalOrigin}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;

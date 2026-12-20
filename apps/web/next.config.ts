import path from "node:path";
import type { NextConfig } from "next";

const apiInternalOrigin = process.env.API_INTERNAL_ORIGIN ?? "http://localhost:4000";
const monorepoRoot =
  path.basename(process.cwd()) === "web"
    ? path.resolve(process.cwd(), "../..")
    : process.cwd();

const nextConfig: NextConfig = {
  outputFileTracingRoot: monorepoRoot,
  transpilePackages: ["@aeropool/shared"],
  serverExternalPackages: ["zod"],
  poweredByHeader: false,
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

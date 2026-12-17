import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@aeropool/shared"],
  poweredByHeader: false,
};

export default nextConfig;

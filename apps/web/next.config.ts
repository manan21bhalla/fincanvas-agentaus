import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Our internal packages export TypeScript source, so Next.js compiles them itself.
  transpilePackages: ["@fincanvas/shared"],
  // Type-checked links: a typo in an href is a build error, not a broken link.
  typedRoutes: true,
  // Don't advertise the framework in response headers.
  poweredByHeader: false,
};

export default nextConfig;

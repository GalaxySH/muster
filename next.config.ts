import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server bundle for a small Docker runtime image.
  output: "standalone",
  reactStrictMode: true,
  // Don't advertise the framework/version in an X-Powered-By response header.
  poweredByHeader: false,
  // The release tag the image is built from (the deploy script sets it; see
  // docs/deploy.md, "Releasing"). Inlined at build time, so the footer's version
  // (src/lib/version.ts) needs nothing from the runtime environment.
  env: {
    APP_RELEASE_TAG: process.env.APP_RELEASE_TAG ?? "",
  },
  experimental: {
    serverActions: {
      // File uploads flow through server actions (evidence ≤15 MB, roster
      // workbook ≤10 MB); the 1 MB default would reject them.
      bodySizeLimit: "20mb",
    },
  },
};

export default nextConfig;

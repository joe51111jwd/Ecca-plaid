import type { NextConfig } from "next";

// Each parallel dev/e2e server can use its own build dir (NEXT_DIST_DIR) so several can run from one checkout.
const distDir = process.env.NEXT_DIST_DIR || ".next";

/**
 * Other hostnames the app is reached under: a hosted demo or a tunnel in front of `next dev`. Next.js refuses its dev
 * assets and its server actions from a hostname it was not started with unless that hostname is listed.
 * Comma-separated hostnames, no scheme, e.g. `NEXT_ALLOWED_ORIGINS=demo.example.com,*.tunnel.example.com`.
 */
const extraOrigins = (process.env.NEXT_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  distDir,
  poweredByHeader: false,
  ...(extraOrigins.length > 0
    ? {
        allowedDevOrigins: extraOrigins,
        experimental: { serverActions: { allowedOrigins: extraOrigins } },
        // Someone looking at a hosted copy should not see the development badge in the corner.
        devIndicators: false as const,
      }
    : {}),
  // Packages that must be loaded by Node at runtime rather than bundled (WASM / native / worker assets).
  serverExternalPackages: ["@electric-sql/pglite", "pg", "pdfjs-dist", "drizzle-kit"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The short public link (stipend-v5.vercel.app) opens the Stipend page at its root.
  async rewrites() {
    return {
      beforeFiles: [{ source: "/", has: [{ type: "host", value: "stipend-v5.vercel.app" }], destination: "/stipend/v5" }],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      // Embeddable surfaces may be framed by partner sites; everything else may not.
      { source: "/embed/:path*", headers: securityHeaders },
      {
        source: "/((?!embed/).*)",
        // SAMEORIGIN (not DENY) so the dashboard can show an uploaded PDF inline; other sites still cannot frame us.
        headers: [...securityHeaders, { key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
    ];
  },
};

export default nextConfig;

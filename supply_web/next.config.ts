import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Operational app: every screen is per-user and live, nothing is prerendered.
  cacheComponents: false,
  partialPrefetching: false,
  // NEXT_OUTPUT=standalone builds the self-contained server the desktop wrapper starts.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  
  // the browser needs the zone too: taken from APP_TZ when the app is built
  env: { NEXT_PUBLIC_APP_TZ: process.env.APP_TZ || "Africa/Cairo" },
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
      ] },
      // the service worker and the offline page must always be re-checked so an update is noticed
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Service-Worker-Allowed", value: "/" }] },
      { source: "/offline.html", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

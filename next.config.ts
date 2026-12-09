import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "api.mapbox.com" },
      { protocol: "https", hostname: "*.cloudfront.net" },
      { protocol: "https", hostname: "dgtzuqphqg23d.cloudfront.net" },
      { protocol: "https", hostname: "d35tn3x5zm6xrc.cloudfront.net" },
    ],
  },
  // Bike fit tool: a static, browser-only app in public/fit (source: ~/Projects/cyclinghawaii-bikefit).
  async rewrites() {
    return [{ source: "/fit", destination: "/fit/index.html" }];
  },
  async headers() {
    const fit = [
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(self)" },
    ];
    return [
      { source: "/fit", headers: fit },
      { source: "/fit/:path*", headers: fit },
      { source: "/fit/vendor/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;

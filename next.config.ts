import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Locally this project sits inside the DPMI/ workspace with a parent lockfile;
// a standalone GitHub/Vercel checkout has its own lockfile and no parent one.
const parentRoot = path.resolve(process.cwd(), "..");
const useParentRoot = existsSync(path.join(parentRoot, "package-lock.json"));

const isProd = process.env.NODE_ENV === "production";

const baseSecurityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const productionOnlyHeaders = isProd
  ? [
      {
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      },
      {
        key: "Content-Security-Policy",
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' https://vercel.live https://*.vercel.app",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
          "frame-ancestors 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "object-src 'none'",
        ].join("; "),
      },
    ]
  : [];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Cache Components (PPR/dynamicIO) requires every client hook (useRouter,
  // usePathname, etc.) used by a prerendered page to sit inside a Suspense
  // boundary or be declared dynamic. This whole app is an authenticated
  // dashboard where every admin/investor page is inherently per-request
  // (auth, role, live balances), so static prerendering buys nothing here
  // and the strict check only breaks builds on shared layout components
  // like AdminShell/InvestorShell that read the route and session. Disabled
  // rather than wrapping dozens of pages in Suspense for no practical gain.
  turbopack: {
    ...(useParentRoot ? { root: parentRoot } : {}),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...baseSecurityHeaders, ...productionOnlyHeaders],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
      },
    ];
  },
};

export default nextConfig;

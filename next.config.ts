import type { NextConfig } from "next";

const vercelWorkersShim = `${process.cwd()}/app/vercel/cloudflare-workers.ts`;
const isVercelBuild = process.env.VERCEL === "1";
// The public homepage and the authenticated dashboard share the URL "/".
// Never send a returning browser or the offline worker to the marketing page.
const guestHome = {
  source: "/",
  has: [{ type: "host" as const, value: "(?:njora\\.de|njora\\.vercel\\.app)" }],
  missing: [
    { type: "cookie" as const, key: "__Host-njora_session" },
    { type: "cookie" as const, key: "geldraum_session" },
    { type: "cookie" as const, key: "__Host-njora_browser" },
    { type: "header" as const, key: "x-njora-offline-shell", value: "1" },
  ],
};
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self' https://appleid.apple.com",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  ...(isVercelBuild ? {
    turbopack: {
      resolveAlias: {
        "cloudflare:workers": "./app/vercel/cloudflare-workers.ts",
      },
    },
    webpack(config) {
      config.resolve.alias = {
        ...config.resolve.alias,
        "cloudflare:workers": vercelWorkersShim,
      };
      return config;
    },
  } : {}),
  async rewrites() {
    return {
      beforeFiles: [{ ...guestHome, destination: "/login" }],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        ...(process.env.NODE_ENV === "production" ? [{ key: "Content-Security-Policy", value: contentSecurityPolicy }] : []),
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
      ],
    }, {
      ...guestHome,
      headers: [{ key: "X-Njora-Page", value: "public" }],
    }, {
      source: "/api/:path*",
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
    }, {
      source: "/api/chatgpt/authorize",
      headers: [
        { key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self' https://chatgpt.com/connector_platform_oauth_redirect; frame-ancestors 'none'; base-uri 'none'" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    }];
  },
};

export default nextConfig;

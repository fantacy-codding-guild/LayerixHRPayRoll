import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Content Security Policy without nonces (pages stay static). Everything is served from this origin: no third-party
// scripts, fonts or images. 'unsafe-eval' only in development (React's dev tooling needs it).
// Open signup's robot check (Cloudflare Turnstile) is the one exception, and only when its key is configured.
const turnstile = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? " https://challenges.cloudflare.com" : "";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${turnstile}`,
  ...(turnstile ? [`frame-src${turnstile}`] : []),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  `connect-src 'self'${turnstile}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const security = [
  { key: "X-Frame-Options", value: "DENY" }, // older browsers; frame-ancestors above for the rest
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=(), usb=()" },
  // browsers only honour HSTS over HTTPS, so this is harmless on http://localhost
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },

  poweredByHeader: false,

  // Phase 8.6: the Docker image builds with NEXT_OUTPUT=standalone (a small self-contained server). Left off for local
  // builds: on Windows, standalone output can need Developer Mode for symlinks.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),

  async headers() {
    return [
      { source: "/(.*)", headers: security },
      // config headers replace a route's own header of the same name, so the page CSP skips receipt files:
      // that route sends a stricter one (sandbox, nothing may run)
      { source: "/((?!api/expenses/receipts/).*)", headers: [{ key: "Content-Security-Policy", value: csp }] },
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

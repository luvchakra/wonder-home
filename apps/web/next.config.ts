import path from "node:path";

import type { NextConfig } from "next";

import { testIconRewrites } from "@wonderhome/core/brand/test-icons";
import { isTestEnvironment } from "@wonderhome/core/platform/environment";
import { publicFileCacheHeaders } from "@wonderhome/core/security/cache-policy";
import { MEMBERS_ROBOTS_META } from "@wonderhome/core/security/exposure";
import { builtFileHeaders, securityHeaders } from "@wonderhome/core/security/headers";

const nextConfig: NextConfig = {
  transpilePackages: ["@wonderhome/core"],
  // The Cloud Run image (apps/web/Dockerfile, docs/hosting.md) runs the
  // self-contained server Next traces into .next/standalone. Only that build
  // asks for it, so `next start` (local runs, the E2E suite) is unchanged.
  // The trace root is the monorepo (the build runs in apps/web), so
  // packages/core's files come along.
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const, outputFileTracingRoot: path.join(process.cwd(), "../..") }
    : {
        // The picture library "sharp" (46 MB) rides along with next/og, which draws the same picture without it, and
        // Vercel resizes photos itself (the Cloud Run image above doesn't, so it keeps it). Every kept version stores
        // its functions, against 10 GB for the account (docs/vercel-usage.md, "Storage").
        outputFileTracingExcludes: { "/*": ["../../node_modules/sharp/**/*", "../../node_modules/@img/**/*"] },
      }),
  poweredByHeader: false,
  // The invitation postcard and the brand's share card read their fonts from disk at request time.
  outputFileTracingIncludes: { "/e/[token]/opengraph-image": ["./assets/invite/**"], "/e/[token]/card": ["./assets/invite/**"], "/platform-admin/branding": ["./assets/invite/**"], "/brand/[set]/[file]": ["./public/manifest.webmanifest"] },
  // Icon and primitive libraries are imported by name; this keeps each route's
  // bundle to the handful it actually renders.
  experimental: {
    optimizePackageImports: ["lucide-react", "radix-ui"],
    // HomeSend's upload forms post a photo, PDF or voice note to a Server
    // Action. Next's 1 MB default refused most phone photos outright; this
    // matches the 4 MB the upload forms promise (the hosting platform's own
    // request-body ceiling is 4.5 MB, so larger files need a direct upload).
    serverActions: { bodySizeLimit: "4.5mb" },
    // A screen visited in the last 30 seconds opens from the browser's own
    // copy instead of a fresh server render, so moving between the five
    // areas is instant. Only this tab keeps it, and any write purges all of
    // it: a Server Action that revalidates or touches a cookie (sign-in,
    // sign-out), and router.refresh() after a write made by fetch
    // (client-writes.test.ts holds every such caller to that).
    // docs/progress/2026-10-29-caching-strategy.md lists the windows.
    staleTimes: { dynamic: 30 },
  },
  // The addresses Meta, app stores and people type for a privacy policy or
  // terms land on the one public page that says both. Redirects run before
  // the sign-in gate, so these never ask anyone to sign in.
  async redirects() {
    return [
      { source: "/privacy", destination: "/legal#your-information", permanent: true },
      { source: "/privacy-policy", destination: "/legal#your-information", permanent: true },
      { source: "/terms", destination: "/legal", permanent: true },
      // Screens folded into one home (design/UI-SIMPLIFICATION-v1.md): old
      // links in sent notifications, e-mails and bookmarks keep working.
      { source: "/household/notifications", destination: "/settings/notifications#household", permanent: true },
      { source: "/household/delivery", destination: "/settings/notifications#delivery", permanent: true },
      { source: "/household/members", destination: "/family", permanent: true },
      { source: "/family/events/:eventId", destination: "/calendar/events/:eventId", permanent: true },
      { source: "/settings/whatsapp", destination: "/settings/connections#whatsapp", permanent: true },
      { source: "/settings/voice-assistants", destination: "/settings/connections#voice", permanent: true },
      { source: "/household/connections", destination: "/settings/connections#accounts", permanent: true },
      { source: "/household/integrations/school", destination: "/settings/connections#school", permanent: true },
      { source: "/household/integrations", destination: "/settings/connections", permanent: true },
      { source: "/household", destination: "/settings?tab=household", permanent: true },
      { source: "/household/address", destination: "/settings?tab=household#address", permanent: true },
      { source: "/household/activity", destination: "/settings?tab=household#activity", permanent: true },
    ];
  },
  // On the test environment the icons and manifest carry a TEST band, so an
  // installed test app reads apart from the real one (brand/test-icons.ts).
  // Production gets no rewrites and serves exactly the files it did.
  async rewrites() {
    return { beforeFiles: testIconRewrites(isTestEnvironment()), afterFiles: [], fallback: [] };
  },
  async headers() {
    // The user guide is for signed-in members: never stored by a shared
    // cache or the browser's back-forward cache, and never indexed.
    const membersOnly = [
      { key: "Cache-Control", value: "private, no-store, max-age=0" },
      { key: "X-Robots-Tag", value: MEMBERS_ROBOTS_META },
    ];
    return [
      // No page is material for AI training or AI answers; signed-in pages
      // also say noindex in their own robots meta (layout.tsx).
      { source: "/:path*", headers: [...securityHeaders(), { key: "X-Robots-Tag", value: "noai, noimageai" }] },
      { source: "/_next/static/:path*", headers: builtFileHeaders() },
      // Icons, the share card and the manifest: cached by name (security/cache-policy.ts).
      ...publicFileCacheHeaders(),
      { source: "/help", headers: membersOnly },
      { source: "/help/:path*", headers: membersOnly },
      // An applicant's status page carries their token in its address:
      // never cached, never indexed, never sent on as a referrer.
      {
        source: "/careers/status",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: MEMBERS_ROBOTS_META },
        ],
      },
    ];
  },
};

export default nextConfig;

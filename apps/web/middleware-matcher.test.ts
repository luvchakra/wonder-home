import { describe, expect, it } from "vitest";

import { config } from "./middleware";

// Next matches the pattern against the whole path, as a regular expression.
const runs = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

describe("which requests the session middleware sees (audit B9)", () => {
  it("runs on every page and every member-facing API route", () => {
    for (const path of ["/", "/today", "/ai", "/sign-in", "/platform-admin", "/household/settings", "/api/v1/households/h1/conversation", "/api/v1/households/h1/webhooks", "/api/v1/households/h1/webhooks/w1", "/api/v1/billing/checkout", "/api/v1/notifications", "/api/v1/calendar/subscriptions", "/api/versions"]) {
      expect(runs(path), path).toBe(true);
    }
  });

  it("skips built assets, public files by extension and the routes other services, schedulers and monitors call", () => {
    for (const path of ["/_next/static/chunks/a.js", "/_next/image", "/favicon.ico", "/sw.js", "/manifest.webmanifest", "/robots.txt", "/sitemap.xml", "/icon-192.png", "/brand/mark.svg", "/fonts/sora.woff2", "/api/v1/whatsapp/webhook", "/api/v1/billing/webhook", "/api/v1/billing/webhook/stripe", "/api/v1/homesend/email/webhook", "/api/v1/auth/email-hook", "/api/v1/platform/webhook-delivery", "/api/v1/platform/retention", "/api/v1/notifications/dispatch", "/api/v1/calendar/subscriptions/sync", "/api/v1/health/ready", "/api/v1/security/csp-report", "/api/version"]) {
      expect(runs(path), path).toBe(false);
    }
  });
});

"use client";

/**
 * The error screens tell the server that a screen broke in this browser, so
 * the platform's owner hears of it (`observability/crash-alerts.ts`). An error
 * with a digest came from the server, which has reported it already.
 */
export function reportBrokenScreen(error: Error & { digest?: string }): void {
  if (error.digest) return;
  try {
    void fetch("/api/v1/security/crash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: String(error.name).slice(0, 60), message: String(error.message).slice(0, 500), path: window.location.pathname.slice(0, 300) }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // The error screen stands on its own.
  }
}

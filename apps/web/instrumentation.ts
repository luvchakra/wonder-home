import type { Instrumentation } from "next";

import { assertConfiguration } from "@wonderhome/core/config/startup";

/**
 * Runs once when the server starts. Configuration problems stop the deployment
 * here rather than surfacing as a 500 on whichever request needs them first.
 *
 * Only the public scope is asserted: the service-role key is required by the
 * code paths that actually use it (packages/core/src/db/admin.ts), so a
 * deployment that never crosses a household boundary is not forced to hold a
 * key that bypasses RLS.
 *
 * The Household Context Store (HomeBrain 3.0) is switched on here, in every
 * Node server instance, so a domain write anywhere marks the stored context
 * behind and rebuilds it after that response (`after()`), and a HomeTalk
 * turn reads it. Without a service-role key or the table it answers null
 * and reads fall back to the live path. Imported only for Node, so the edge
 * bundle never carries it.
 *
 * Settings saved in the platform admin are laid over the environment here
 * too (`platform/settings/runtime-env.ts`): saved value, then the variable,
 * then the reader's default.
 *
 * Crash alerts (2026-12-24) are switched on here for the live site: an
 * unhandled failure emails the platform's owner (`observability/crash-alerts.ts`).
 */
export async function register() {
  assertConfiguration("public");
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ enableContextStore }, { after }, { enablePlatformSettings }, { enableCrashAlerts }, { adminClientFor, adminGrant }] = await Promise.all([
      import("@wonderhome/core/homebrain/context-store"),
      import("next/server"),
      import("@wonderhome/core/platform/settings/server"),
      import("@wonderhome/core/observability/crash-alerts"),
      import("@wonderhome/core/db/admin-context"),
    ]);
    enableContextStore({ schedule: (task) => after(task) });
    enableCrashAlerts({
      admin: () => adminClientFor(adminGrant.worker("crash-alerts", "record an unhandled failure and email the platform's owner")),
      schedule: (task) => after(task),
    });
    await enablePlatformSettings();
  }
}

/** Every exception a screen, an action or a route let through: Next calls this for each. */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { crashedWith, whereOf } = await import("@wonderhome/core/observability/crash-alerts");
  const digest = (error as { digest?: unknown } | null)?.digest;
  crashedWith(error, whereOf(context.routePath), typeof digest === "string" ? digest : null);
};

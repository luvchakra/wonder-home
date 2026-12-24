import { z } from "zod";

import { requireUser } from "@wonderhome/core/api/auth";
import { defineRoute } from "@wonderhome/core/api/route";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { crashedWith, whereOf } from "@wonderhome/core/observability/crash-alerts";
import { hitRateLimit } from "@wonderhome/core/security/rate-limit";

const input = z.object({ name: z.string().max(60), message: z.string().max(500), path: z.string().startsWith("/").max(300) });

/**
 * A screen broke in a member's browser: the platform's owner is told, on the
 * live site. Signed-in people only, ten an hour each; what is kept is the
 * page's pattern and the error's type, never who sent it (`crash-alerts.ts`).
 */
export const POST = defineRoute({ input, authenticate: requireUser }, async ({ body, actor }) => {
  const admin = adminClientFor(adminGrant.worker("crash-report", "count a browser's crash reports against its member's limit"));
  if (await hitRateLimit(admin, "crash.report", actor.userId)) crashedWith(body, whereOf(body.path), null, "browser");
  return { received: true };
});

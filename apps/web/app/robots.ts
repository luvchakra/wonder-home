import type { MetadataRoute } from "next";

import { siteOrigin } from "@wonderhome/core/notifications/email";
import { robotsRules } from "@wonderhome/core/security/exposure";

/**
 * robots.txt: the public pages and the sitemap for search engines, invite
 * links for chat link previews, and nothing at all for AI crawlers
 * (`security/exposure.ts`).
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: robotsRules(), sitemap: `${siteOrigin()}/sitemap.xml` };
}

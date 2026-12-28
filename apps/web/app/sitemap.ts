import type { MetadataRoute } from "next";

import { siteOrigin } from "@wonderhome/core/notifications/email";
import { sitemapUrls } from "@wonderhome/core/security/exposure";

/**
 * sitemap.xml: the public pages, for search engines (`security/exposure.ts`).
 * Built once per release, so a crawler reading it uses no server time. It
 * gives no "last changed" date, because nothing records a true one.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapUrls(siteOrigin()).map((url) => ({ url }));
}

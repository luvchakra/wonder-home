import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { brandFile, isBrandFile, readBrandFile } from "@wonderhome/core/brand/files";
import { brand, rebrand } from "@wonderhome/core/brand/identity";
import { brandColors } from "@wonderhome/core/brand/palette";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { isTestEnvironment } from "@wonderhome/core/platform/environment";

/**
 * The pictures and web manifest of the brand saved in Platform admin →
 * Branding. Public, like the files in `public/` they stand in for: a browser,
 * a phone's home screen and a chat app fetch them with no session, and they
 * hold nothing of any household. The set in the address changes on every
 * save, so a copy can be kept for a day and a new logo still shows at once.
 */
export const dynamic = "force-dynamic";

const KEPT = { "cache-control": "public, max-age=86400, s-maxage=86400" };

export async function GET(_request: Request, { params }: { params: Promise<{ set: string; file: string }> }): Promise<Response> {
  const { set, file } = await params;
  if (file === "manifest.webmanifest") {
    return Response.json(await manifest(set), { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } });
  }
  if (!/^[a-z0-9]{8,40}$/.test(set) || !isBrandFile(file)) return new Response(null, { status: 404 });
  // A server that has not heard of this set yet reads the store itself, never the older set it keeps.
  const bytes =
    set === brand().saved.files
      ? await brandFile(file)
      : await readBrandFile(adminClientFor(adminGrant.worker("brand-files", "read a saved brand picture")), file);
  if (!bytes) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", ...KEPT } });
}

/** `public/manifest.webmanifest` with the saved name, icons and page colour; everything else, its identity included, stays. */
async function manifest(set: string): Promise<Record<string, unknown>> {
  const own = JSON.parse(await publicFile("manifest.webmanifest")) as Record<string, unknown>;
  const { name, shortName, tagline, saved } = brand();
  const test = isTestEnvironment() ? " Test" : "";
  const { background } = brandColors();
  const icon = (file: string, size: number, purpose: string) => ({ src: `/brand/${set}/${file}`, sizes: `${size}x${size}`, type: "image/png", purpose });
  return {
    ...own,
    name: name + test,
    short_name: shortName + test,
    description: saved.tagline ? tagline : rebrand(String(own.description ?? "")),
    background_color: background,
    theme_color: background,
    ...(saved.files ? { icons: [icon("icon-192.png", 192, "any"), icon("icon-512.png", 512, "any"), icon("icon-maskable-512.png", 512, "maskable")] } : {}),
  };
}

/** A file of `public/`, wherever the server was started from (the app folder, or the repository root). */
async function publicFile(name: string): Promise<string> {
  return readFile(join(process.cwd(), "public", name), "utf8").catch(() => readFile(join(process.cwd(), "apps/web/public", name), "utf8"));
}

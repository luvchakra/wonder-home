import type { SupabaseClient } from "@supabase/supabase-js";

import { adminClientFor, adminGrant } from "../db/admin-context";
import { log } from "../observability/logger";
import { brand } from "./identity";

/**
 * The brand's pictures as saved in Platform admin → Branding
 * (`public.platform_brand_files`): the uploaded logo and everything drawn from
 * it. Server only. A picture is never needed for a page to work, so a read
 * that fails answers null and the caller shows the product's own.
 */
export const BRAND_FILES = ["logo.png", "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "mark-email.png", "share-card.png"] as const;
export type BrandFile = (typeof BRAND_FILES)[number];

export function isBrandFile(name: string): name is BrandFile {
  return (BRAND_FILES as readonly string[]).includes(name);
}

/** The set in use and its files, once per server; a new set starts empty. */
let kept: { set: string; files: Map<BrandFile, Promise<Buffer | null>> } = { set: "", files: new Map() };

export function brandFile(name: BrandFile): Promise<Buffer | null> {
  const set = brand().saved.files ?? "";
  if (kept.set !== set) kept = { set, files: new Map() };
  const { files } = kept;
  const hit = files.get(name);
  if (hit) return hit;
  const reading = readBrandFile(adminClientFor(adminGrant.worker("brand-files", "read a saved brand picture")), name).catch(() => null);
  files.set(name, reading);
  // A miss is asked again next time: a save may still be on its way.
  void reading.then((bytes) => {
    if (!bytes) files.delete(name);
  });
  return reading;
}

export async function readBrandFile(admin: SupabaseClient, name: BrandFile): Promise<Buffer | null> {
  const { data, error } = await admin.from("platform_brand_files").select("png").eq("name", name).maybeSingle();
  if (error) {
    log.warn("brand picture unreadable", { reason: error.code ?? "unknown" });
    return null;
  }
  return data ? Buffer.from(data.png as string, "base64") : null;
}

/** Replaces the whole set in one statement; whatever is not in it is removed after. */
export async function saveBrandFiles(admin: SupabaseClient, actorProfileId: string, files: Partial<Record<BrandFile, Buffer>>): Promise<boolean> {
  const now = new Date().toISOString();
  const rows = Object.entries(files).map(([name, png]) => ({ name, png: png.toString("base64"), updated_at: now, updated_by: actorProfileId }));
  const { error } = rows.length > 0 ? await admin.from("platform_brand_files").upsert(rows) : { error: null };
  if (error) {
    log.warn("brand pictures not saved", { reason: error.code ?? "unknown" });
    return false;
  }
  const gone = BRAND_FILES.filter((name) => !files[name]);
  if (gone.length === 0) return true;
  const { error: left } = await admin.from("platform_brand_files").delete().in("name", gone);
  return !left;
}

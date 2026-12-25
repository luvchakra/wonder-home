"use server";

import { randomBytes } from "node:crypto";

import { revalidatePath } from "next/cache";

import { readBrandFile, saveBrandFiles } from "@wonderhome/core/brand/files";
import { BRAND_KEYS, PRODUCT_NAME, PRODUCT_TAGLINE, savedBrandFrom, type BrandField, type SavedBrand } from "@wonderhome/core/brand/identity";
import { DEFAULT_COLORS, colorProblem } from "@wonderhome/core/brand/palette";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { reportError } from "@wonderhome/core/observability/error-reporter";
import { mayEdit, settingDefinition, validateSetting } from "@wonderhome/core/platform/settings/registry";
import { forgetRuntimeEnv, freshRuntimeEnv } from "@wonderhome/core/platform/settings/runtime-env";
import { clearSetting, loadStoredSettings, saveSetting } from "@wonderhome/core/platform/settings/store";

import { checkedLogo, drawBrandPictures } from "../../_lib/brand-pictures";
import { platformStaff } from "../../_lib/platform-staff";

export type BrandingState = { tone: "info" | "risk" | null; message: string | null; savedAt?: number };

const FIELDS = ["name", "shortName", "tagline", "description", "primary", "secondary", "background", "ink"] as const satisfies readonly BrandField[];

/** Saving the product's own value is the same as saving nothing: the field goes back to following the product. */
const OWN: Partial<Record<BrandField, string>> = { name: PRODUCT_NAME, tagline: PRODUCT_TAGLINE, ...DEFAULT_COLORS };

const refuse = (message: string): BrandingState => ({ tone: "risk", message });

/**
 * Saves the whole brand at once (owner, 2026-12-25). Everything is checked
 * before anything is written; the pictures are drawn and stored first and the
 * setting that points at them is written last, so a save that stops half way
 * leaves people the brand they had. Each word and colour is an ordinary
 * platform setting, so each change is in the audit log with its old value.
 */
export async function saveBrandingAction(_previous: BrandingState, formData: FormData): Promise<BrandingState> {
  const staff = await platformStaff("settings.manage");
  if (!staff || !mayEdit(settingDefinition(BRAND_KEYS.name)!, staff.role)) return refuse("Your role can see the branding but not change it.");

  const reset = formData.get("original") === "1";
  const next: SavedBrand = {};
  if (!reset) {
    for (const field of FIELDS) {
      const raw = formData.get(field);
      const value = typeof raw === "string" ? raw.trim() : "";
      if (!value) continue;
      const checked = validateSetting(settingDefinition(BRAND_KEYS[field])!, value);
      if (!checked.ok) return refuse(checked.message);
      if (checked.value !== OWN[field]) next[field] = checked.value;
    }
    const problem = colorProblem(next);
    if (problem) return refuse(problem);
  }

  const admin = adminClientFor(adminGrant.platformAdmin(staff, "save the branding"));
  try {
    const before = savedBrandFrom(await loadStoredSettings(admin));

    const upload = formData.get("logo");
    let logo: Buffer | null = null;
    if (!reset && typeof upload === "string" && upload && upload !== "remove") {
      logo = checkedLogo(upload);
      if (!logo) return refuse("That picture couldn't be read as a logo. Try a PNG, JPG or SVG.");
    } else if (!reset && upload !== "remove" && before.logo) {
      logo = await readBrandFile(admin, "logo.png");
      if (!logo) return refuse("The saved logo couldn't be read just now, so nothing was changed. Try again.");
    }
    if (logo) next.logo = "custom";

    const branded = Object.keys(next).length > 0;
    if (branded) {
      if (!(await saveBrandFiles(admin, staff.profileId, await drawBrandPictures(next, logo)))) return refuse("The logo and icons couldn't be saved just now. Nothing changed; try again.");
      next.files = randomBytes(8).toString("hex");
    }

    for (const field of [...FIELDS, "logo", "files"] as const) {
      const value = next[field];
      if (value === before[field]) continue;
      const result = value ? await saveSetting(admin, staff.profileId, BRAND_KEYS[field], value) : await clearSetting(admin, staff.profileId, BRAND_KEYS[field]);
      if (!result.ok) {
        forgetRuntimeEnv();
        return refuse(result.reason === "limited" ? "That's a lot of changes in a minute, so only part of this was saved. Wait a minute, then save again." : "Only part of this was saved. Save again.");
      }
    }
    if (!branded) await saveBrandFiles(admin, staff.profileId, {});
  } catch (thrown) {
    reportError({ message: "Branding not saved", context: { area: "branding" }, cause: thrown });
    return refuse("The branding couldn't be saved just now. Try again.");
  }

  forgetRuntimeEnv();
  await freshRuntimeEnv();
  revalidatePath("/", "layout");
  return { tone: "info", message: reset ? "Back to the original branding, everywhere within a minute." : "Saved. The app, emails and messages use it within a minute.", savedAt: Date.now() };
}

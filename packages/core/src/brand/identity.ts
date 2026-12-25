/**
 * What this product is called and how it looks, as staff set it in Platform
 * admin → Branding (owner, 2026-12-25: "the entire application can be managed
 * from one place as far as branding is concerned").
 *
 * **The code keeps saying "WonderHome".** That word is the product's own
 * spelling in every message, prompt, rule and stored row, and it becomes the
 * saved name only where words leave for a person:
 *
 * - on a screen, in the JSX runtime (`branded/jsx-runtime.ts`), so no screen
 *   has to remember to ask, and a new one is right on the day it is written;
 * - in catalog messages, in `i18n/translate.ts`;
 * - in what is sent or spoken: email, push, WhatsApp, Alexa, Gemini Live and
 *   read-aloud, each at its one sending point.
 *
 * So a rename touches no data, no translation and no model evaluation, and
 * going back is only clearing the setting.
 *
 * Runs on the server and in the browser. The server reads the saved settings
 * its loader keeps (`platform/settings/runtime-env.ts`); the browser reads
 * what the root layout wrote on `<html data-brand>`. This module imports
 * nothing, because the JSX runtime puts it in every bundle.
 */

/** The product's own spelling: the word the code uses, and the name until another is saved. */
export const PRODUCT_NAME = "WonderHome";
export const PRODUCT_TAGLINE = "Less mental load. More family time!";
export const PRODUCT_DESCRIPTION =
  "WonderHome runs the admin of family life — what needs attention, what was handled, and what is coming — so your family can get on with living it.";

export const BRAND_KEYS = {
  name: "WONDERHOME_BRAND_NAME",
  shortName: "WONDERHOME_BRAND_SHORT_NAME",
  tagline: "WONDERHOME_BRAND_TAGLINE",
  description: "WONDERHOME_BRAND_DESCRIPTION",
  primary: "WONDERHOME_BRAND_PRIMARY",
  secondary: "WONDERHOME_BRAND_SECONDARY",
  background: "WONDERHOME_BRAND_BACKGROUND",
  ink: "WONDERHOME_BRAND_INK",
  files: "WONDERHOME_BRAND_FILES",
  logo: "WONDERHOME_BRAND_LOGO",
} as const;

export type BrandField = keyof typeof BRAND_KEYS;
/** Only what was saved; a field left alone is absent and the product's own value stands. */
export type SavedBrand = Partial<Record<BrandField, string>>;

export type Brand = {
  name: string;
  /** Under the icon on a home screen. */
  shortName: string;
  tagline: string;
  description: string;
  saved: SavedBrand;
};

/** The settings loader's state (`runtime-env.ts`), found by its name so this module needs no import. */
const SETTINGS_STATE = Symbol.for("wonderhome.platform-settings.runtime-env");

function brandOf(saved: SavedBrand): Brand {
  const name = saved.name || PRODUCT_NAME;
  return {
    name,
    shortName: saved.shortName || name,
    tagline: saved.tagline || PRODUCT_TAGLINE,
    description: saved.description || replaceIn(PRODUCT_DESCRIPTION, name),
    saved,
  };
}

/** The saved brand fields in a set of settings. */
export function savedBrandFrom(settings: Readonly<Record<string, string | undefined>>): SavedBrand {
  const saved: SavedBrand = {};
  for (const [field, key] of Object.entries(BRAND_KEYS) as [BrandField, string][]) {
    const value = settings[key]?.trim();
    if (value) saved[field] = value;
  }
  return saved;
}

let seen: unknown;
let current: Brand = brandOf({});

/** The brand now. Cheap enough to ask on every element: it is worked out again only when the settings change. */
export function brand(): Brand {
  if (typeof document !== "undefined") {
    if (seen === undefined) {
      const root = document.documentElement;
      // The crash page (`global-error.tsx`) replaces the document; keep what was read before it.
      if (root) {
        seen = root;
        try {
          current = brandOf(JSON.parse(root.dataset.brand ?? "{}") as SavedBrand);
        } catch {
          current = brandOf({});
        }
      }
    }
    return current;
  }
  const stored = (globalThis as Record<symbol, { stored?: Record<string, string> } | undefined>)[SETTINGS_STATE]?.stored;
  if (stored !== seen) {
    seen = stored;
    current = brandOf(savedBrandFrom(stored ?? {}));
  }
  return current;
}

/**
 * What the browser is given on `<html data-brand>`: only what a client
 * component draws with, and nothing at all while the brand is untouched.
 */
export function brandForBrowser(): string | undefined {
  const { name, tagline, logo, files } = brand().saved;
  const sent = { name, tagline, logo, files };
  return Object.values(sent).some(Boolean) ? JSON.stringify(sent) : undefined;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * "WonderHome" → `name`. A capital straight after is part of an identifier
 * ("WonderHomeAddIntent") and is left alone. A name that itself contains the
 * word is matched whole first, so words that pass two of the places above
 * come out the same as words that pass one.
 */
function replaceIn(text: string, name: string): string {
  if (name === PRODUCT_NAME || !text.includes(PRODUCT_NAME)) return text;
  const pattern = name.includes(PRODUCT_NAME) ? new RegExp(`${escaped(name)}|${PRODUCT_NAME}(?![A-Z])`, "g") : /WonderHome(?![A-Z])/g;
  return text.replace(pattern, () => name);
}

/** The tagline as English screens write it, with either ending. */
const TAGLINE_TEXT = /Less mental load\. More family time[.!]/g;

/** Text on its way to a person, in the saved name and tagline. */
export function rebrand(text: string): string {
  const { name, saved } = brand();
  if (!saved.name && !saved.tagline) return text;
  const named = replaceIn(text, name);
  const tagline = saved.tagline;
  return tagline && named.includes("Less mental load.") ? named.replace(TAGLINE_TEXT, () => tagline) : named;
}

/** Every string inside a plain value (a message about to be sent), rebranded. */
export function rebrandDeep<T>(value: T): T {
  const { saved } = brand();
  if (!saved.name && !saved.tagline) return value;
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") return rebrand(item);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object" && Object.getPrototypeOf(item) === Object.prototype) {
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    }
    return item;
  };
  return walk(value) as T;
}

/**
 * What a person said, with the saved name put back to the product's own, which
 * is the one HomeTalk's rules and models know. A name nobody would say for
 * anything else ("HappyNest", "Our Place") is recognised anywhere; one that
 * may be an ordinary word ("Nest") only where they are calling it by name:
 * "Hey Nest, add milk", "thanks Nest".
 */
export function unbrand(said: string): string {
  const { name, saved } = brand();
  if (!saved.name) return said;
  const word = escaped(name).replace(/ /g, "\\s*");
  if (/[a-z][A-Z]| /.test(name)) return said.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "giu"), PRODUCT_NAME);
  return said
    .replace(new RegExp(`^(\\s*(?:(?:hey|hi|hello|ok|okay|so|thanks|thank you|please|namaste)[,\\s]+)?)${word}(?=[\\s,.!?:]|$)`, "iu"), `$1${PRODUCT_NAME}`)
    .replace(new RegExp(`^(\\s*(?:thanks|thank you|bye|goodbye|good night|good morning|hello|hi|hey)[,\\s]+(?:.{0,20}[,\\s])?)${word}(?=\\s*[.!?]*\\s*$)`, "iu"), `$1${PRODUCT_NAME}`);
}

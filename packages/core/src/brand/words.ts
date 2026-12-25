import { brand, escaped, PRODUCT_NAME, rebrand } from "./identity";

/**
 * The brand's words where only the server needs them. Apart from
 * `identity.ts` because that module is in every page's JavaScript.
 */

const PRODUCT_DESCRIPTION =
  "WonderHome runs the admin of family life — what needs attention, what was handled, and what is coming — so your family can get on with living it.";

/** One sentence about the app, for search engines and shared links. */
export function brandDescription(): string {
  return brand().saved.description || rebrand(PRODUCT_DESCRIPTION);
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

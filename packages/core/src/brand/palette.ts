import { brand, type SavedBrand } from "./identity";
import { GRADIENTS } from "./mark";

/**
 * The brand's colours, from the four staff choose in Platform admin →
 * Branding to every token that is drawn from them (`ui-theme.css`).
 *
 * A saved colour gives its hue and strength; the lightness of each token stays
 * what the design fixed, so white text on a button, and a soft tint behind an
 * icon, read as well in any brand colour as they do in the original. The main
 * colour is darkened where white text on it would fall under 4.5:1.
 *
 * The colours that mean something (handled green, attention amber, risk red,
 * each area's own colour) are not the brand's and never change here.
 */

export const DEFAULT_COLORS = { primary: "#6366f1", secondary: "#10b981", background: "#fbf8f3", ink: "#0f172a" } as const;
export type BrandColors = { primary: string; secondary: string; background: string; ink: string };

export const HEX = /^#[0-9a-f]{6}$/;

export function brandColors(saved: SavedBrand = brand().saved): BrandColors {
  const pick = (field: keyof BrandColors) => (HEX.test(saved[field] ?? "") ? saved[field]! : DEFAULT_COLORS[field]);
  return { primary: pick("primary"), secondary: pick("secondary"), background: pick("background"), ink: pick("ink") };
}

type Rgb = [number, number, number];
export type Oklch = { l: number; c: number; h: number };

const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb;
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** WCAG's contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = rgbOf(hex).map(linear) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function oklchOf(hex: string): Oklch {
  const [r, g, b] = rgbOf(hex).map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

/** As a hex, for what reads no CSS (an email, a drawn picture); strength is reduced until it fits sRGB. */
export function hexOf({ l, c, h }: Oklch): string {
  for (let chroma = c; ; chroma = chroma < 0.004 ? 0 : chroma * 0.96) {
    const a = chroma * Math.cos((h * Math.PI) / 180);
    const b = chroma * Math.sin((h * Math.PI) / 180);
    const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
    if (chroma > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) continue;
    return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, gamma(Math.max(0, v)))) * 255).toString(16).padStart(2, "0")).join("")}`;
  }
}

/** The colour of every committing action: the chosen one, darkened only as far as white text on it needs. */
export function actionColor(primary: string): string {
  const chosen = oklchOf(primary);
  let color = primary;
  for (let l = chosen.l; contrast(color, "#ffffff") < 4.5 && l > 0.1; l -= 0.01) color = hexOf({ ...chosen, l });
  return color;
}

/** The mark's tile, running from the main colour to the second one. */
export function markStops(saved: SavedBrand = brand().saved): { offset: number; color: string }[] {
  if (!saved.primary && !saved.secondary) return GRADIENTS.tile.stops.map((stop) => ({ ...stop }));
  const { primary, secondary } = brandColors(saved);
  const mix = rgbOf(primary).map((v, i) => v * 0.45 + rgbOf(secondary)[i]! * 0.55);
  const middle = `#${mix.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
  return [
    { offset: 0, color: primary },
    { offset: 0.55, color: middle },
    { offset: 1, color: secondary },
  ];
}

const round = (value: number) => Number(value.toFixed(3));

/** The rules the root layout adds after `ui-theme.css`; empty while no colour is saved. Built from checked hex values only. */
export function brandCss(saved: SavedBrand = brand().saved): string {
  const colors = brandColors(saved);
  const light: string[] = [];
  const dark: string[] = [];

  if (saved.primary || saved.secondary) {
    const [from, middle, to] = markStops(saved);
    light.push(`--wh-mark-from:${from!.color}`, `--wh-mark-middle:${middle!.color}`, `--wh-mark-to:${to!.color}`);
    const start = saved.primary ? actionColor(colors.primary) : "oklch(0.585 0.204 277)";
    const end = saved.secondary ? colors.secondary : "oklch(0.696 0.149 162.5)";
    light.push(`--wh-gradient-primary:linear-gradient(135deg, ${start} 0%, ${end} 100%)`);
  }
  if (saved.primary) {
    const action = actionColor(colors.primary);
    const { l, c, h } = oklchOf(action);
    const hue = round(h);
    const at = (lightness: number, strength: number, alpha = "") => `oklch(${round(lightness)} ${round(Math.min(c, strength))} ${hue}${alpha})`;
    light.push(
      `--wh-primary:${action}`,
      `--wh-primary-hover:${hexOf({ l: Math.max(0.1, l - 0.06), c, h })}`,
      `--wh-primary-soft:${at(0.955, 0.035)}`,
      `--wh-primary-glow:${at(l, c, " / 0.28")}`,
      `--wh-tone-ai:${at(Math.min(l, 0.55), 0.15)}`,
      `--wh-tone-ai-soft:${at(0.955, 0.035)}`,
      `--wh-gradient-orb:radial-gradient(circle at 30% 30%, ${at(0.9, 0.06)}, ${at(0.7, 0.14)} 45%, ${at(0.541, 0.247)} 100%)`,
    );
    dark.push(
      `--wh-primary:${at(0.73, 0.16)}`,
      `--wh-primary-hover:${at(0.79, 0.16)}`,
      `--wh-primary-soft:${at(0.32, 0.055)}`,
      `--wh-primary-glow:${at(0.73, 0.16, " / 0.3")}`,
    );
  }
  if (saved.background) {
    const page = oklchOf(colors.background);
    const shade = (lightness: number) => hexOf({ ...page, l: page.l + lightness });
    light.push(`--wh-background:${colors.background}`, `--wh-surface-muted:${shade(-0.02)}`, `--wh-border:${shade(-0.065)}`, `--wh-border-strong:${shade(-0.125)}`);
  }
  if (saved.primary || saved.background) {
    const wash = saved.primary ? oklchOf(colors.primary) : { l: 0, c: 0.035, h: 277 };
    const warm = saved.background ? oklchOf(colors.background) : { l: 0, c: 0.035, h: 60 };
    const cool = `oklch(0.955 ${round(Math.min(wash.c, 0.035))} ${round(wash.h)} / 0.9)`;
    const page = `oklch(0.965 ${round(Math.min(warm.c * 2, 0.035))} ${round(warm.h)} / 0.9)`;
    light.push(
      `--wh-gradient-page:radial-gradient(60rem 30rem at 15% -10%, ${page}, transparent 60%), radial-gradient(50rem 28rem at 110% 10%, ${cool}, transparent 55%)`,
      `--wh-gradient-hero:linear-gradient(160deg, ${saved.background ? colors.background : "oklch(0.985 0.012 70)"} 0%, oklch(0.965 ${round(Math.min(wash.c, 0.028))} ${round(wash.h)}) 100%)`,
    );
  }
  if (saved.ink) {
    const ink = oklchOf(colors.ink);
    const lighter = (l: number) => hexOf({ l, c: Math.min(ink.c, 0.035), h: ink.h });
    light.push(`--wh-foreground:${colors.ink}`, `--wh-foreground-muted:${lighter(0.48)}`, `--wh-foreground-subtle:${lighter(0.6)}`, `--wh-brand-letter-ink:${colors.ink}`);
  }
  // Doubled selectors, so these win over ui-theme.css whichever stylesheet the browser reads last.
  const rule = (selector: string, lines: string[]) => (lines.length > 0 ? `${selector}{${lines.join(";")}}` : "");
  return rule(":root:root", light) + rule(':root:root[data-theme="dark"]', dark);
}

/** What stops a colour being saved, in the words the form shows; null when it reads well. */
export function colorProblem(saved: SavedBrand): string | null {
  const { background, ink } = brandColors(saved);
  if (oklchOf(background).l < 0.9) return "The page background has to be a very light colour: cards stay white and text stays dark on it.";
  if (contrast(ink, background) < 7 || contrast(ink, "#ffffff") < 7) return "The text colour is too light to read easily on the page. Pick a darker one.";
  return null;
}

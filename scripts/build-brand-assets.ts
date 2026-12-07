/**
 * Writes every brand asset on disk from the one geometry module.
 *
 * Icons are the assets most likely to rot: they are binary, they live far
 * from the component they should match, and nobody notices a stale one until
 * it is on somebody's home screen. So none of them are hand-made. This reads
 * `packages/core/src/brand/mark.ts` — the same module the React mark renders
 * from — and writes the SVGs and PNGs `apps/web/public` serves.
 *
 * Run it with `npm run brand`. `npm run brand -- --check` re-renders
 * everything into memory and fails if what is on disk differs, which is what
 * CI runs, so an edit to the mark that does not reach the icons cannot merge.
 *
 * Still writes a light and a dark file pair (`icon.svg` / `icon-dark.svg`,
 * and the PNGs alongside them) because `layout.tsx` picks between them by
 * `prefers-color-scheme` — the current mark's own gradient tile is opaque
 * and self-contained, so the two render identically, but the pair stays so
 * neither this generator nor the metadata that selects between them needs
 * to change if a future mark goes back to reading its surface. The maskable
 * variants carry the extra padding the Android safe zone needs — without
 * them a launcher crops a circle straight through the roof.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  GRADIENTS,
  HEART_PATH,
  HOUSE_PATH,
  VIEW_BOX,
  WORDMARK_COLORS,
  WORDMARK_LETTERS,
  TAGLINE,
} from "../packages/core/src/brand/mark.ts";
import {
  TEST_APP_NAME,
  TEST_APP_SHORT_NAME,
  TEST_BAND_COLOR,
  TEST_ICON_DIR,
} from "../packages/core/src/brand/test-icons.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "apps", "web", "public");

type Scheme = "light" | "dark";

/**
 * The mark on its own rounded tile.
 *
 * Every asset here is tiled: a file on disk cannot adapt to what it lands on,
 * so it brings its own surface, and that surface is also what fills the house
 * body and cuts the leaf's halo. The bare, surface-aware mark is the React component's job.
 *
 * `padding` is in viewBox units, and is the only difference between an icon
 * meant to be shown whole and a maskable one a launcher may crop.
 */
function markSvg(options: { scheme: Scheme; padding?: number; test?: boolean }): string {
  const { padding = 0, test = false } = options;
  const span = VIEW_BOX + padding * 2;
  const tile = GRADIENTS.tile;

  const stops = tile.stops
    .map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.color}"/>`)
    .join("");
  const defs = `<linearGradient id="tile" x1="${tile.x1}" y1="${tile.y1}" x2="${tile.x2}" y2="${tile.y2}" gradientUnits="userSpaceOnUse">${stops}</linearGradient>`;

  const background = `<rect x="${-padding}" y="${-padding}" width="${span}" height="${span}" rx="${span * 0.2237}" fill="url(#tile)"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-padding} ${-padding} ${span} ${span}" width="${span}" height="${span}">
  <defs>
    ${defs}
  </defs>
  ${background}
  <path d="${HOUSE_PATH}" fill="#ffffff"/>
  <path d="${HEART_PATH}" fill="url(#tile)"/>${test ? testBand(padding, span) : ""}
</svg>
`;
}

/**
 * The test environment's marker: a band across the foot of the tile reading
 * TEST (brand/test-icons.ts). The letters are drawn as strokes, not text, so
 * the PNGs do not depend on the fonts of the machine that renders them and
 * `--check` stays byte-stable in CI. Kept inside the maskable safe zone.
 */
function testBand(padding: number, span: number): string {
  const top = 51;
  const bottom = 60;
  const mid = (top + bottom) / 2;
  const width = 6;
  const gap = 2.5;
  const left = (VIEW_BOX - (width * 4 + gap * 3)) / 2;
  const letter = (shape: "T" | "E" | "S", x: number): string => {
    const r = x + width;
    if (shape === "T") return `M${x} ${top + 1}H${r}M${x + width / 2} ${top + 1}V${bottom}`;
    if (shape === "E") return `M${r} ${top + 1}H${x + 1}V${bottom - 1}H${r}M${x + 1} ${mid}H${r - 1}`;
    return `M${r} ${top + 1}H${x + 1}V${mid}H${r - 1}V${bottom - 1}H${x}`;
  };
  const letters = (["T", "E", "S", "T"] as const).map((shape, i) => letter(shape, left + i * (width + gap))).join("");
  return `
  <clipPath id="band"><rect x="${-padding}" y="${-padding}" width="${span}" height="${span}" rx="${span * 0.2237}"/></clipPath>
  <rect x="${-padding}" y="47" width="${span}" height="${span - padding - 47}" fill="${TEST_BAND_COLOR}" clip-path="url(#band)"/>
  <path d="${letters}" fill="none" stroke="#ffffff" stroke-width="2" stroke-linejoin="miter"/>`;
}


/** The page's own background, which the share card brings with it. */
const CARD_SURFACE = "#fbf8f3";
const MUTED = "#5b6577";

const FONTS = join(ROOT, "assets", "fonts");

/**
 * The card a link turns into when somebody shares it.
 *
 * WhatsApp, iMessage and every group chat that matters show this and
 * nothing else — no CSS, no fonts of the page's own, one flat image. So it
 * is rendered here from the same geometry the header draws, against the
 * product's own cream, with Sora from `assets/fonts` because nothing
 * outside the browser has the brand's typeface otherwise.
 *
 * 1200x630 is the size every platform crops from safely, and the content
 * sits well inside that so a square crop still contains the whole mark and
 * the name.
 */
async function shareCard(): Promise<Buffer> {
  const width = 1200;
  const height = 630;

  const markSize = 200;
  const mark = await sharp(Buffer.from(markSvg({ scheme: "light" })))
    .resize(markSize, markSize)
    .png()
    .toBuffer();

  // Pango markup, one span per letter, so the card's wordmark is the exact
  // same rainbow WORDMARK_LETTERS draws live rather than a second logo
  // guessed into alignment by hand.
  const wordmarkText = WORDMARK_LETTERS.map(
    (letter) => `<span foreground="${WORDMARK_COLORS.light[letter.tone]}">${letter.char}</span>`,
  ).join("");
  const wordmark = await sharp({
    text: {
      text: wordmarkText,
      font: "Sora Bold",
      fontfile: join(FONTS, "Sora-Bold.ttf"),
      rgba: true,
      dpi: 900,
    },
  })
    .png()
    .toBuffer();

  const tagline = await sharp({
    text: {
      text: `<span foreground="${MUTED}">${TAGLINE}</span>`,
      font: "Sora",
      fontfile: join(FONTS, "Sora-Regular.ttf"),
      rgba: true,
      dpi: 330,
    },
  })
    .png()
    .toBuffer();

  const wordmarkMeta = await sharp(wordmark).metadata();
  const taglineMeta = await sharp(tagline).metadata();

  // Laid out as one centred column, measured rather than guessed, so a
  // longer tagline re-centres itself instead of drifting off the card.
  const gapAfterMark = 44;
  const gapAfterWordmark = 28;
  const block = markSize + gapAfterMark + (wordmarkMeta.height ?? 0) + gapAfterWordmark + (taglineMeta.height ?? 0);
  const top = Math.round((height - block) / 2);

  return sharp({
    create: { width, height, channels: 4, background: CARD_SURFACE },
  })
    .composite([
      { input: mark, top, left: Math.round((width - markSize) / 2) },
      {
        input: wordmark,
        top: top + markSize + gapAfterMark,
        left: Math.round((width - (wordmarkMeta.width ?? 0)) / 2),
      },
      {
        input: tagline,
        top: top + markSize + gapAfterMark + (wordmarkMeta.height ?? 0) + gapAfterWordmark,
        left: Math.round((width - (taglineMeta.width ?? 0)) / 2),
      },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

type Asset = { path: string; bytes: Buffer };

async function png(svg: string, size: number): Promise<Buffer> {
  return sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}

async function build(): Promise<Asset[]> {
  const assets: Asset[] = [];
  const add = (path: string, bytes: Buffer | string) =>
    assets.push({ path, bytes: typeof bytes === "string" ? Buffer.from(bytes) : bytes });

  for (const scheme of ["light", "dark"] as Scheme[]) {
    const tile = markSvg({ scheme });
    // Maskable icons lose their outer ~10% to whatever shape a launcher wants.
    const maskable = markSvg({ scheme, padding: VIEW_BOX * 0.14 });
    const suffix = scheme === "light" ? "" : "-dark";

    add(`icon${suffix}.svg`, tile);
    add(`icon-192${suffix}.png`, await png(tile, 192));
    add(`icon-512${suffix}.png`, await png(tile, 512));
    add(`icon-maskable-512${suffix}.png`, await png(maskable, 512));
  }

  // Apple ignores the manifest and takes this one flat file, which is always
  // shown on the user's own wallpaper — so it is the light tile, full bleed.
  add("apple-touch-icon.png", await png(markSvg({ scheme: "light" }), 180));

  // The test environment's copies, marked TEST (brand/test-icons.ts); a test
  // server serves these in place of the ones above.
  for (const scheme of ["light", "dark"] as Scheme[]) {
    const tile = markSvg({ scheme, test: true });
    const maskable = markSvg({ scheme, padding: VIEW_BOX * 0.14, test: true });
    const suffix = scheme === "light" ? "" : "-dark";
    add(`${TEST_ICON_DIR}/icon${suffix}.svg`, tile);
    add(`${TEST_ICON_DIR}/icon-192${suffix}.png`, await png(tile, 192));
    add(`${TEST_ICON_DIR}/icon-512${suffix}.png`, await png(tile, 512));
    add(`${TEST_ICON_DIR}/icon-maskable-512${suffix}.png`, await png(maskable, 512));
  }
  add(`${TEST_ICON_DIR}/apple-touch-icon.png`, await png(markSvg({ scheme: "light", test: true }), 180));
  add(`${TEST_ICON_DIR}/manifest.webmanifest`, await testManifest());

  // What a shared link looks like in a group chat.
  add("og.png", await shareCard());

  return assets;
}

/** The production manifest with the test app's name, so the two installs read apart. */
async function testManifest(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(PUBLIC, "manifest.webmanifest"), "utf8"));
  manifest.name = TEST_APP_NAME;
  manifest.short_name = TEST_APP_SHORT_NAME;
  delete manifest.related_applications;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

async function main(): Promise<void> {
  const check = process.argv.includes("--check");
  const assets = await build();
  const stale: string[] = [];

  for (const asset of assets) {
    const target = join(PUBLIC, asset.path);

    if (check) {
      const current = await readFile(target).catch(() => null);
      const same = current !== null && digest(current) === digest(asset.bytes);
      if (!same) stale.push(relative(ROOT, target));
      continue;
    }

    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, asset.bytes);
  }

  if (check && stale.length > 0) {
    console.error(
      `Brand assets are out of date:\n${stale.map((path) => `  ${path}`).join("\n")}\n\n` +
        "The mark changed but the icons on disk did not. Run `npm run brand`.",
    );
    process.exit(1);
  }

  console.log(
    check
      ? `Brand assets are current (${assets.length} files).`
      : `Wrote ${assets.length} brand assets to apps/web/public.`,
  );
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

await main();

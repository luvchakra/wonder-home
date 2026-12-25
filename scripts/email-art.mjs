/**
 * Writes `packages/core/src/email/art.ts`: the two pictures every WonderHome
 * email carries inside itself, shrunk to a few kilobytes and kept as base64 so
 * the server needs no file at run time. Run it after changing either picture:
 *
 *   node scripts/email-art.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "apps/web/public");

const PICTURES = [
  { name: "mark", source: "icon-192.png", width: 108, colours: 64 },
  { name: "home", source: "email/hello-home.png", width: 960, colours: 128 },
];

const entries = await Promise.all(
  PICTURES.map(async ({ name, source, width, colours }) => {
    const png = await sharp(join(PUBLIC, source)).resize({ width }).png({ palette: true, colours, compressionLevel: 9, effort: 10 }).toBuffer();
    console.log(`${name}: ${width} px wide, ${(png.length / 1024).toFixed(1)} KB`);
    return `  ${name}: "${png.toString("base64")}",`;
  }),
);

writeFileSync(
  join(ROOT, "packages/core/src/email/art.ts"),
  `/** Written by \`scripts/email-art.mjs\`; don't edit by hand. PNGs as base64. */\nexport const EMAIL_ART = {\n${entries.join("\n")}\n} as const;\n`,
);

/**
 * How big each server function of the last `next build` is, and whether the picture library "sharp" got into them.
 *
 *   node scripts/function-size.mjs [--max 25]     (run from the app's folder, after a build)
 *
 * Every release that is kept stores its functions, and the free plan allows 10 GB for the whole account; over it, new
 * releases can be refused. Hosting resizes pictures itself, so "sharp" (about 45 MB) is only needed by an app that
 * calls it in its own code. Exits with 1 when a function is over the limit. See docs/operations.md, Usage.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const at = process.argv.indexOf("--max");
const max = at < 0 ? 25 : Number(process.argv[at + 1]);
const root = join(".next", "server");
const lists = existsSync(root) ? readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".nft.json")) : [];
if (!lists.length) {
  console.log("FAILED: no build found here. Run the build first.");
  process.exit(2);
}

const mb = (n) => n / 1024 / 1024;
const rows = lists
  .map((list) => {
    let size = 0;
    let sharp = 0;
    for (const file of JSON.parse(readFileSync(join(root, list), "utf8")).files) {
      const path = resolve(root, dirname(list), file);
      const stat = statSync(path, { throwIfNoEntry: false });
      if (!stat?.isFile()) continue;
      size += stat.size;
      if (/[\\/]node_modules[\\/](sharp|@img)[\\/]/.test(path)) sharp += stat.size;
    }
    return { name: list.replace(/\.js\.nft\.json$/, ""), size, sharp };
  })
  .sort((a, b) => b.size - a.size);

const over = rows.filter((r) => mb(r.size) > max);
const withSharp = rows.filter((r) => r.sharp).length;
for (const r of rows.slice(0, 3)) console.log(`${mb(r.size) > max ? "LOOK" : "ok  "} ${r.name}: ${mb(r.size).toFixed(1)} MB${r.sharp ? `, of which sharp ${mb(r.sharp).toFixed(1)}` : ""}`);
console.log(`${over.length} of ${rows.length} over ${max} MB, ${withSharp} with sharp.`);
process.exitCode = over.length ? 1 : 0;

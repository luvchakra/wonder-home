/** Starts WonderHome itself on this machine, joined only to the local database and the meter. */
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { createServer } from "node:net";

const ROOT = new URL("../..", import.meta.url).pathname;
/** Copied from this shell. Everything else (live keys, tokens, other providers) is left out on purpose. */
const KEPT = ["PATH", "HOME", "LANG", "TMPDIR", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"];

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

export async function startApp({ env, meterUrl, log }) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn("npx", ["next", "dev", "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: `${ROOT}apps/web`,
    detached: true,
    env: {
      ...Object.fromEntries(KEPT.filter((key) => process.env[key]).map((key) => [key, process.env[key]])),
      NODE_ENV: "development",
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: env.url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.publishable,
      SUPABASE_SERVICE_ROLE_KEY: env.serviceRole,
      WONDERHOME_FLAG_VOICE_CONVERSATION: "1",
      // The real key never reaches the app: the meter adds it.
      ...(meterUrl ? { WONDERHOME_AI_KEY: "ai-tester-no-real-key", WONDERHOME_AI_PROVIDER: "anthropic", ANTHROPIC_BASE_URL: meterUrl } : { WONDERHOME_AI_KEY: "" }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = createWriteStream(log);
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  };
  // Its own process group, so stopping the run by hand must stop it too.
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { stop(); process.exit(130); });
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    if (child.exitCode !== null) break;
    const up = await fetch(`${url}/sign-in`, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (up?.ok) return { url, stop };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  stop();
  throw new Error(`The app did not start; see ${log}`);
}

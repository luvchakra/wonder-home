import { resolveVoiceName } from "./google";
import type { VoiceOption } from "./provider";
import type { VoiceSettings } from "./settings";

/**
 * The named voice a household's replies are spoken in, kept per server.
 *
 * A reply is spoken a sentence at a time, each its own request, and each used
 * to fetch Google's voice catalogue afresh. When one of those fetches failed
 * the voice was left unnamed, Google chose a different one, and the voice
 * changed mid-reply (owner, 2026-12-12). A voice once resolved is now reused:
 * the catalogue is asked again only after a few hours, and a failed ask keeps
 * the voice already in use rather than letting Google choose.
 */
const FRESH_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;

type Remembered = { name: string; at: number };
const remembered = new Map<string, Remembered>();

function keyFor(scope: string, settings: VoiceSettings): string {
  return [scope, settings.language.toLowerCase(), settings.tier, settings.gender].join("|");
}

export async function chosenVoiceName(input: {
  /** Whose voice this is, e.g. the household id: never shared across households. */
  scope: string;
  settings: VoiceSettings;
  catalogue: (language: string) => Promise<VoiceOption[]>;
  now?: number;
}): Promise<string | null> {
  const { scope, settings, catalogue } = input;
  if (settings.voiceName) return settings.voiceName;

  const now = input.now ?? Date.now();
  const key = keyFor(scope, settings);
  const known = remembered.get(key);
  if (known && now - known.at < FRESH_MS) return known.name;

  // One retry: a single dropped call should not change how the home sounds.
  let available: VoiceOption[] = [];
  for (let attempt = 0; attempt < 2 && available.length === 0; attempt += 1) {
    available = await catalogue(settings.language).catch(() => []);
  }

  if (available.length === 0) return known?.name ?? null;

  const name = resolveVoiceName(settings, available);
  if (name) {
    if (remembered.size >= MAX_ENTRIES && !remembered.has(key)) {
      const oldest = remembered.keys().next().value;
      if (oldest !== undefined) remembered.delete(oldest);
    }
    remembered.set(key, { name, at: now });
  }
  return name ?? known?.name ?? null;
}

/** For tests only. */
export function forgetChosenVoices(): void {
  remembered.clear();
}

/**
 * The household context's short memory, and the one way to make it forget.
 *
 * A conversation is a burst of questions about the same home, so what was
 * read is kept for `CONTEXT_TTL_MS` rather than re-read for "and tomorrow?".
 * The other half of that bargain is that any successful change to the
 * household forgets it at once, so the next read shows the change.
 *
 * Deliberately free of domain imports: every repository that writes calls
 * `invalidateHouseholdContext`, and it must not drag the context engine in
 * after it.
 */

/** Enough for a whole conversation's worth of follow-ups, short enough that a change shows up. */
export const CONTEXT_TTL_MS = 45_000;

type CacheEntry = { at: number; value: Promise<unknown> };

/**
 * On `globalThis`: Next builds `instrumentation.ts`, which reads the stored
 * context, and each route, which writes, as separate module graphs. With a map
 * in each, a write forgot only its own, and HomeTalk went on answering from
 * before the change ("I didn't add anything") for `CONTEXT_TTL_MS` (2026-12-25).
 */
const MEMORY_KEY = Symbol.for("wonderhome.contextMemory");
type ContextMemory = { cache: Map<string, CacheEntry>; changedAt: Map<string, number> };
const { cache, changedAt } = ((globalThis as Record<symbol, unknown>)[MEMORY_KEY] ??= { cache: new Map(), changedAt: new Map() }) as ContextMemory;

/** When this server last changed the household, or 0: the stored context's own mark may not have landed yet. */
export function householdChangedAt(householdId: string): number {
  return changedAt.get(householdId) ?? 0;
}

/**
 * The Household Context Store's ear (HomeBrain 3.0 phase A): told the
 * household id after every successful write, so the stored context is
 * marked stale and a rebuild queued. Registered by `context/store.ts`;
 * nothing here imports it, so a repository that writes still drags no
 * reads in. Never awaited by a write, and never allowed to throw into one.
 */
const WRITE_LISTENER = Symbol.for("wonderhome.contextWriteListener");
type WithListener = typeof globalThis & { [WRITE_LISTENER]?: ((householdId: string) => void) | null };

/** On `globalThis` for the same reason as the store's reader (`repository.ts`): instrumentation and routes are separate bundles. */
export function setContextWriteListener(listener: ((householdId: string) => void) | null): void {
  (globalThis as WithListener)[WRITE_LISTENER] = listener;
}

/** Forgets everything read about this household. Call after any successful write. */
export function invalidateHouseholdContext(householdId: string): void {
  const prefix = `${householdId}:`;
  changedAt.set(householdId, Date.now());
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
  try {
    (globalThis as WithListener)[WRITE_LISTENER]?.(householdId);
  } catch {
    // The store's problem, never the write's.
  }
}

/** Forgets everything, for a write that does not say which household it touched. */
export function invalidateAllHouseholdContexts(): void {
  cache.clear();
}

/**
 * A repository write that forgets the household's context once it has
 * succeeded — after, never before, so a read racing the write cannot put
 * the old state back. A write that throws changed nothing and forgets
 * nothing. `householdOf` names the household from the write's own
 * arguments; null forgets every household, for the rare write that does
 * not carry one.
 */
export function invalidatesContext<A extends unknown[], R>(
  write: (...args: A) => Promise<R>,
  householdOf: (...args: A) => string | null,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const result = await write(...args);
    const householdId = householdOf(...args);
    if (householdId) invalidateHouseholdContext(householdId);
    else invalidateAllHouseholdContexts();
    return result;
  };
}

/**
 * Anything read about a household that is asked for again a moment later,
 * kept for `CONTEXT_TTL_MS`. A failed read is not kept.
 */
export function householdMemory<T>(householdId: string, key: string, load: () => Promise<T>): Promise<T> {
  const full = `${householdId}:${key}`;
  const now = Date.now();
  const hit = cache.get(full);
  if (hit && now - hit.at < CONTEXT_TTL_MS) return hit.value as Promise<T>;
  const value = load().catch((thrown) => {
    cache.delete(full);
    throw thrown;
  });
  cache.set(full, { at: now, value });
  return value;
}

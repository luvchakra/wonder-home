/** How often a busy chat on screen looks for what others have said. Each look is a page made on the server (docs/vercel-usage.md). */
export const BUSY_REFRESH_MS = 10_000;
const MINUTE = 60_000;

/**
 * How long to wait between looks, by how long the chat has been quiet (no new
 * message, touch or key): 10 seconds while people are talking, then half a
 * minute, then a minute; after an hour it stops until someone touches it.
 */
export function refreshEveryMs(quietMs: number): number | null {
  if (quietMs < 2 * MINUTE) return BUSY_REFRESH_MS;
  if (quietMs < 10 * MINUTE) return 30_000;
  if (quietMs < 60 * MINUTE) return MINUTE;
  return null;
}

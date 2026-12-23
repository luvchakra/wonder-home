import { appPath } from "./app-path";

/**
 * The screen this tab was on before HomeTalk (2026-12-23), so HomeTalk can
 * offer what is useful there and know what "this" is. A path and a time, in
 * this tab only: nothing about what the screen showed, and nothing is sent
 * until HomeTalk is opened.
 */
const KEY = "wh.last-screen";
/** Coming back to HomeTalk after this long is a new conversation, not a question about that screen. */
export const LAST_SCREEN_MS = 10 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function rememberScreen(path: string, store: Store, now: number = Date.now()): void {
  if (path === "/ai" || path.startsWith("/ai/") || !appPath(path)) return;
  try {
    store.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Storage may be full or refused: HomeTalk then simply opens as it always did.
  }
}

export function lastScreen(store: Store, now: number = Date.now()): string | null {
  try {
    const kept = JSON.parse(store.getItem(KEY) ?? "null") as { path?: unknown; at?: unknown } | null;
    if (!kept || typeof kept.at !== "number" || now - kept.at > LAST_SCREEN_MS) return null;
    return appPath(kept.path);
  } catch {
    return null;
  }
}

/** Once its question was asked, the screen is no longer what is being talked about. */
export function forgetScreen(store: Store): void {
  try {
    store.removeItem(KEY);
  } catch {
    // Nothing kept, nothing to forget.
  }
}

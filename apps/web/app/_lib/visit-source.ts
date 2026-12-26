import { sourceOfVisit } from "@wonderhome/core/marketing/member-source";

/**
 * Where this visit came from, kept in this browser tab only until the person
 * joins (HOME-99): no cookie, nothing that outlives the tab. A browser that
 * refuses storage simply has none, and the member is counted as "unknown".
 */
const KEY = "wh-visit-source";

export function readVisitSource(): string {
  try {
    return window.sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

/** The first public page of a visit decides; a later one never changes it. */
export function keepVisitSource(): void {
  try {
    if (window.sessionStorage.getItem(KEY) !== null) return;
    window.sessionStorage.setItem(KEY, JSON.stringify(sourceOfVisit(window.location.href, document.referrer)));
  } catch {
    // Storage is refused: nothing is kept.
  }
}

export function forgetVisitSource(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Storage is refused: there was nothing to remove.
  }
}

"use client";

import { startTransition, useEffect, useState, useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * How many rows of a long list to draw: the first screenful in the page
 * itself, and every row straight after it is on screen. The first paint then
 * costs the same for 20 things as for 500, and because the rest is drawn as a
 * transition a tap or a keystroke never waits for it. Counts, search and
 * filters always work on the whole list; only the drawing is staged.
 *
 * Only a page that arrives from the server is staged. Coming back to the list
 * inside the app draws all of it at once, so the place left is still there.
 * On a reload the caller holds the undrawn rows' room (`GrownRoom`), so the
 * page has its full height from the start. The browser may still give up on
 * the old place first, as it does on any page that streams in.
 */
export function useGrown(first = 24): (index: number) => boolean {
  // False only while the server's own markup is being taken over.
  const inApp = useSyncExternalStore(never, () => true, () => false);
  const [whole, setWhole] = useState(inApp);
  useEffect(() => {
    startTransition(() => setWhole(true));
  }, []);
  return (index) => whole || index < first;
}

/** The room the rows not drawn yet will take, about: empty, and nothing to a screen reader. */
export function GrownRoom({ rows, rowHeight }: { rows: number; rowHeight: number }) {
  return rows > 0 ? <li aria-hidden role="presentation" style={{ height: rows * rowHeight }} /> : null;
}

"use client";

import { startTransition, useEffect, useState } from "react";

/**
 * How many rows of a long list to draw: the first screenful in the page
 * itself, and every row straight after it is on screen. The first paint then
 * costs the same for 20 things as for 500, and because the rest is drawn as a
 * transition a tap or a keystroke never waits for it. Counts, search and
 * filters always work on the whole list; only the drawing is staged.
 */
export function useGrown(first = 24): (index: number) => boolean {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    startTransition(() => setWhole(true));
  }, []);
  return (index) => whole || index < first;
}

"use client";

import NextLink from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * The link every screen uses in place of `next/link` (HUB-65, docs/vercel-usage.md).
 *
 * Next loads every link on screen in advance, and for WonderHome each of those is a page made on the server: a
 * signed-in screen asked for 10 to 59 nobody had touched. This one loads its page only once someone points at it,
 * touches it or reaches it with the keyboard, so the page is still on its way before the tap ends.
 * `prefetch` given by the caller wins. `quiet-link.test.ts` keeps `next/link` out of the screens.
 */
export default function QuietLink({ prefetch, onPointerEnter, onTouchStart, onFocus, ...props }: ComponentProps<typeof NextLink>) {
  const [near, setNear] = useState(false);
  return (
    <NextLink
      {...props}
      prefetch={prefetch ?? (near ? null : false)}
      onPointerEnter={(event) => {
        setNear(true);
        onPointerEnter?.(event);
      }}
      onTouchStart={(event) => {
        setNear(true);
        onTouchStart?.(event);
      }}
      onFocus={(event) => {
        setNear(true);
        onFocus?.(event);
      }}
    />
  );
}

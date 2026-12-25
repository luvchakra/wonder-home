"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { rememberScreen } from "../../navigation/last-screen";

/** Keeps the screen a person is on, so HomeTalk knows where they came from (navigation/last-screen.ts). */
export function ScreenMemory() {
  const pathname = usePathname();
  useEffect(() => {
    // The time matters as much as the path: leaving a screen open for an hour is still coming from it.
    const keep = () => {
      try {
        rememberScreen(pathname, window.sessionStorage);
      } catch {
        // A browser that refuses storage altogether.
      }
    };
    keep();
    return keep;
  }, [pathname]);
  return null;
}

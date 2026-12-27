"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { mySharingOnAction, reportMyLocationAction } from "../(auth)/location-actions";

/** How often an open, visible app says where it is, while sharing is on. */
const EVERY_MS = 5 * 60_000;

/**
 * Sends this device's position while WonderHome is open and visible, only for
 * a person whose location sharing is on (asked of the server once per app
 * open). Never in the background, never a history: each report overwrites the
 * last. The browser asks the person's permission the first time, and a
 * refusal is simply respected. A visitor who isn't signed in is never asked
 * about: only a member's shell carries `data-signed-in`, and until one is on
 * screen no question goes to the server.
 */
export function LocationReporter() {
  const pathname = usePathname();
  const [member, setMember] = useState(false);
  useEffect(() => {
    if (member) return;
    // A screen may still be streaming in, so look again shortly after it opens.
    const looks = [500, 3_000, 10_000].map((after) => window.setTimeout(() => {
      if (document.querySelector("[data-signed-in]")) setMember(true);
    }, after));
    return () => looks.forEach((timer) => window.clearTimeout(timer));
  }, [pathname, member]);
  useEffect(() => {
    if (!member) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    let stopped = false;
    let timer: number | undefined;
    let last = 0;
    const report = () => {
      if (stopped || document.visibilityState !== "visible" || Date.now() - last < EVERY_MS - 5_000) return;
      last = Date.now();
      navigator.geolocation.getCurrentPosition(
        (position) => {
          void reportMyLocationAction({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy });
        },
        () => {
          // Refused or unavailable: nothing is sent, and nothing is asked again this visit.
          stopped = true;
        },
        { enableHighAccuracy: false, maximumAge: 2 * 60_000, timeout: 20_000 },
      );
    };
    const onVisible = () => report();
    void mySharingOnAction().then((on) => {
      if (!on || stopped) return;
      report();
      timer = window.setInterval(report, EVERY_MS);
      document.addEventListener("visibilitychange", onVisible);
    });
    return () => {
      stopped = true;
      if (timer) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [member]);
  return null;
}

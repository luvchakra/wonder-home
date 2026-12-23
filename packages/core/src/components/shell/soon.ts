import { use } from "react";

/**
 * A shell value the page doesn't wait for: the unread count, the person's
 * photo, the staff link. `requireSession` starts the read and hands over the
 * promise, so every screen begins its own reads one round trip sooner; the
 * header fills the value in when it arrives, inside its own Suspense.
 */
export type Soon<T> = T | Promise<T>;

/** The value, suspending until it is here. Call it below a Suspense boundary. */
export function useSoon<T>(value: Soon<T>): T {
  return isPending(value) ? use(value) : value;
}

function isPending<T>(value: Soon<T>): value is Promise<T> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === "function";
}

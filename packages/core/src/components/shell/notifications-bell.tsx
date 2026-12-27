"use client";

import { Bell } from "lucide-react";
import Link from "../ui/quiet-link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

import { cn } from "../../lib/cn";
import { useSoon, type Soon } from "./soon";

/**
 * The header's bell. On the notifications screen it shows as the place you
 * are — filled and tinted in the active-nav blue (rule 3), with
 * `aria-current` — the way a tab shows it is open (the owner, 2026-10-21).
 * The bell is there at once; its dot and count join when they are read.
 */
export function NotificationsBell({ unread }: { unread: Soon<number> }) {
  const here = usePathname()?.startsWith("/notifications") ?? false;
  return (
    <Link
      href="/notifications"
      aria-current={here ? "page" : undefined}
      className={cn(
        "relative grid size-11 place-items-center rounded-full transition-colors",
        here ? "bg-[var(--wh-primary-soft)] text-[var(--wh-primary)]" : "text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)]",
      )}
    >
      <Bell aria-hidden className="size-5" fill={here ? "currentColor" : "none"} />
      <span className="sr-only">Notifications</span>
      <Suspense fallback={null}>
        <Unread count={unread} />
      </Suspense>
    </Link>
  );
}

function Unread({ count }: { count: Soon<number> }) {
  const unread = useSoon(count);
  if (!unread) return null;
  return (
    <>
      <span className="sr-only">, {unread} unread</span>
      <span aria-hidden className="absolute end-2.5 top-2.5 size-2 rounded-full bg-[var(--wh-attention)] ring-2 ring-[var(--wh-surface)]" />
    </>
  );
}

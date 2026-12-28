import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Nothing can hear yet: amber, a turning ring and no moving bars, so nobody
 * starts talking to a microphone that isn't listening. The same for a live
 * conversation connecting, dictation starting and Firefox's download (owner,
 * 2026-12-28: "also show this message when required").
 */
export function NotReadyYet({ title, hint, quiet = false, children }: { title: string; hint: string; /** A figure that keeps changing isn't read out each time. */ quiet?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 self-center rounded-[1.25rem] bg-[var(--wh-attention-soft)] px-3.5 py-2">
      <LoaderCircle aria-hidden className="size-6 shrink-0 text-[var(--wh-attention)] motion-safe:animate-spin" />
      <div className="min-w-0 flex-1">
        <span role={quiet ? undefined : "status"} aria-live={quiet ? undefined : "assertive"} className="block text-[0.9375rem] font-semibold text-[var(--wh-foreground)]">
          {title}
        </span>
        <span className="block text-xs text-[var(--wh-foreground-muted)]">{hint}</span>
        {children}
      </div>
    </div>
  );
}

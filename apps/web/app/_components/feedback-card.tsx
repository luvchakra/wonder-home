import { ChevronRight, MessageSquareHeart } from "lucide-react";
import Link from "@wonderhome/core/ui/quiet-link";

import { IconTile } from "@wonderhome/core/ui/icon-tile";

/** Send feedback on a phone's Home (owner, 2026-12-25); a computer has it in the sidebar on every screen (rule 14). */
export function FeedbackCard({ title, body }: { title: string; body: string }) {
  return (
    <Link
      href="/feedback"
      className="flex min-h-14 items-center gap-3 rounded-[var(--wh-radius)] border border-[var(--wh-border)] bg-[var(--wh-surface)] px-4 py-3 shadow-[var(--wh-shadow-card)] hover:bg-[var(--wh-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--wh-primary)] lg:hidden"
    >
      <IconTile icon={MessageSquareHeart} tone="people" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-[var(--wh-foreground-muted)]">{body}</span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--wh-foreground-subtle)] rtl:rotate-180" />
    </Link>
  );
}

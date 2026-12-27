import {
  BadgeCheck,
  GraduationCap,
  HandHeart,
  HeartPulse,
  ListChecks,
  MapPin,
  MessageCircle,
  Send,
  ShoppingBasket,
  UserRoundCog,
  Utensils,
  Wallet,
  Wrench,
} from "lucide-react";
import Link from "../ui/quiet-link";
import type { ComponentType } from "react";

import { cn } from "../../lib/cn";
import type { SecondaryNavItem } from "../../navigation/secondary-navigation";
import { IconTile, type IconTone } from "../ui/icon-tile";

export const SECONDARY_ICONS: Record<SecondaryNavItem["icon"], ComponentType<{ className?: string }>> = {
  "list-checks": ListChecks,
  "graduation-cap": GraduationCap,
  "shopping-basket": ShoppingBasket,
  utensils: Utensils,
  wallet: Wallet,
  "hand-heart": HandHeart,
  wrench: Wrench,
  "heart-pulse": HeartPulse,
  "badge-check": BadgeCheck,
  "map-pin": MapPin,
  "message-circle": MessageCircle,
  send: Send,
  "user-round-cog": UserRoundCog,
};

/**
 * A household row in the desktop sidebar: a small tinted tile in the domain's
 * own colour (rule 3) and its name, compact, a soft pill when current. A long
 * name wraps to a second line rather than ellipsising (rule 11).
 */
export function SidebarModuleLink({
  href,
  icon: Icon,
  label,
  active,
  tone,
  badge,
}: {
  href: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  active: boolean;
  tone?: IconTone;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-8 items-center gap-2.5 rounded-[var(--wh-radius-sm)] px-2 py-0.5 text-[0.8125rem] leading-snug font-medium transition-colors",
        active
          ? "bg-[var(--wh-primary-soft)] text-[var(--wh-primary)]"
          : "text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] hover:text-[var(--wh-foreground)]",
      )}
    >
      <IconTile icon={Icon} tone={tone ?? "neutral"} size="sm" className="size-7 [&>svg]:size-3.5" />
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {badge ? <NewBadge count={badge} /> : null}
    </Link>
  );
}

export function NewBadge({ count }: { count: number }) {
  return (
    <span
      aria-label={`${count} new`}
      className="ms-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[var(--wh-primary)] px-1.5 text-[0.6875rem] font-semibold text-white"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function SidebarLink({
  href,
  icon: Icon,
  label,
  active,
  onClick,
  size = "sm",
  tone,
  badge,
}: {
  href: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  active: boolean;
  /** Fires on navigation — a drawer closes itself when a link is actually followed. */
  onClick?: () => void;
  /** "lg" gives a taller, easier-to-tap row for a touch-only drawer. */
  size?: "sm" | "lg";
  /**
   * A household domain's own colour (rule 3), shown as a tinted `IconTile`
   * instead of a bare glyph. Left out for the five primary areas above the
   * domain list, which have never carried a domain colour of their own.
   */
  tone?: IconTone;
  /** How many new things wait behind this link (Notifications); nothing shown at zero. */
  badge?: number;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-[var(--wh-radius-sm)] border-l-[3px] px-2.5 text-[0.8125rem] font-medium transition-colors",
        // "lg" keeps a full 44px touch target (the accessible minimum) while
        // trimming the old 48px so the whole drawer list fits a phone without
        // scrolling; "sm" is the compact desktop-sidebar row.
        size === "lg" ? "min-h-11 text-sm" : "min-h-10",
        active
          ? "border-[var(--wh-primary)] bg-[var(--wh-primary-soft)] text-[var(--wh-primary)]"
          : "border-transparent text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] hover:text-[var(--wh-foreground)]",
      )}
    >
      {tone ? <IconTile icon={Icon} tone={tone} size="sm" /> : <Icon className="size-[1.125rem] shrink-0" />}
      <span className="min-w-0 flex-1">{label}</span>
      {badge ? <NewBadge count={badge} /> : null}
    </Link>
  );
}

import {
  BadgeCheck,
  Calendar,
  Check,
  GraduationCap,
  HandHeart,
  Heart,
  HeartPulse,
  House,
  LayoutGrid,
  ListChecks,
  MapPin,
  MessageCircle,
  MessageSquareHeart,
  Mic,
  Send,
  ShoppingBasket,
  User,
  UserRoundCog,
  Utensils,
  Wallet,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import type { ComponentType } from "react";

import { cn } from "../../lib/cn";
import {
  PRIMARY_NAVIGATION,
  SIDEBAR_AREAS,
  type PrimaryNavItem,
  type PrimaryNavKey,
} from "../../navigation/primary-navigation";
import { currentNavHref } from "../../navigation/current-nav";
import type { SecondaryNavItem } from "../../navigation/secondary-navigation";
import { Wordmark } from "../ui/brand";
import { IconTile, type IconTone } from "../ui/icon-tile";
import type { ShellLabels, ShellViewer } from "./mobile-header";
import { MoreTabButton } from "./nav-drawer";
import { NotificationsBell } from "./notifications-bell";
import { TalkButtonDisc } from "./talk-activity";
import { ViewerMenu } from "./viewer-menu";

/**
 * Today: a calendar in whatever colour the tab itself is (grey resting, blue
 * active — the same rule every other tab icon follows), with a checkmark
 * that stays handled-green regardless, because "the day is planned" is a
 * fact independent of which tab you're looking at.
 */
function TodayTabIcon({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-grid size-5 shrink-0 place-items-center", className)}>
      <Calendar aria-hidden className="size-5" />
      <Check aria-hidden strokeWidth={3.5} className="absolute top-[52%] left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 text-[var(--wh-handled)]" />
    </span>
  );
}

/**
 * Family: two people and the heart between them, rather than Lucide's own
 * flat two-tone `Users` glyph — the front figure follows the tab's own
 * colour, the one behind keeps the household's warm tone, and the heart is
 * the same pink already used for "family" everywhere else in the app.
 */
function FamilyTabIcon({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-block size-5 shrink-0", className)}>
      <User aria-hidden fill="currentColor" strokeWidth={0} className="absolute right-0 bottom-0 size-3.5 text-[var(--wh-tone-money)]" />
      <User aria-hidden fill="currentColor" strokeWidth={0} className="absolute bottom-0 left-0 size-4" />
      <Heart aria-hidden fill="currentColor" strokeWidth={0} className="absolute -top-0.5 left-2.5 size-2.5 text-[var(--wh-tone-people)]" />
    </span>
  );
}

export const ICONS: Record<PrimaryNavItem["icon"], ComponentType<{ className?: string }>> = {
  house: House,
  "calendar-check": TodayTabIcon,
  mic: Mic,
  users: FamilyTabIcon,
  grid: LayoutGrid,
};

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

export type PrimaryNavProps = {
  active: PrimaryNavKey;
  variant: "tabbar" | "sidebar";
  /** Domain links for the sidebar, already filtered for this viewer. */
  secondary?: readonly SecondaryNavItem[];
  /** The current pathname, so a domain link can mark itself current. */
  pathname?: string;
  /** The navigation's words in the viewer's language (story 22-004). */
  labels?: ShellLabels;
  /** Who is looking: the sidebar's bell and pinned card. Absent signed out. */
  viewer?: ShellViewer;
};

export function PrimaryNav({ active, variant, secondary = [], pathname, labels, viewer }: PrimaryNavProps) {
  const labelOf = (item: (typeof PRIMARY_NAVIGATION)[number]) => labels?.nav?.[item.key] ?? item.label;
  if (variant === "sidebar") {
    const domains = secondary.filter((item) => item.key !== "settings");
    const settings = secondary.find((item) => item.key === "settings");
    const currentHref = currentNavHref(pathname, secondary);

    // The mark and bell, the areas (no More), then the household list, which
    // scrolls on its own between them and the pinned card at the foot when the
    // window is shorter than the list, so every area stays reachable (rule 6).
    return (
      <nav
        aria-label="Primary"
        className="sticky top-0 hidden h-dvh w-[var(--wh-sidebar-width)] shrink-0 flex-col border-r border-[var(--wh-border)] bg-[var(--wh-surface)] lg:flex"
      >
        <div className="flex shrink-0 items-center gap-2 px-4 pt-4 pb-3">
          <Link href="/" className="min-w-0 flex-1 px-1">
            {/* The tagline wraps under the name rather than running past the sidebar edge (rule 15). */}
            <Wordmark tagline taglineClassName="whitespace-normal" />
          </Link>
          {viewer ? <NotificationsBell unread={viewer.unread ?? 0} /> : null}
        </div>

        <ul className="shrink-0 space-y-0.5 px-3">
          {SIDEBAR_AREAS.map((item) => {
            const Icon = ICONS[item.icon];
            const isActive = item.key === active;
            return (
              <li key={item.key}>
                <SidebarAreaLink href={item.href} icon={Icon} label={labelOf(item)} active={isActive} />
              </li>
            );
          })}
        </ul>

        <div aria-hidden className="mx-5 mt-3 h-px shrink-0 bg-[var(--wh-border)]" />

        <div data-testid="sidebar-modules" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-2">
          {domains.length > 0 ? (
            <>
              <p className="mb-1 px-2 text-[0.625rem] font-semibold tracking-[0.12em] text-[var(--wh-foreground-subtle)] uppercase">
                {labels?.household ?? "Household"}
              </p>
              <ul className="space-y-px">
                {domains.map((item) => (
                  <li key={item.key}>
                    <SidebarModuleLink
                      href={item.href}
                      icon={SECONDARY_ICONS[item.icon]}
                      label={item.label}
                      tone={item.tone}
                      badge={item.badge}
                      active={item.href === currentHref}
                    />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>

        {settings || viewer ? (
          <div className="shrink-0 space-y-1 border-t border-[var(--wh-border)] px-3 pt-2 pb-3">
            {labels?.feedback ? (
              <SidebarModuleLink href="/feedback" icon={MessageSquareHeart} label={labels.feedback} tone="people" active={pathname === "/feedback"} />
            ) : null}
            {settings ? (
              <SidebarModuleLink
                href={settings.href}
                icon={SECONDARY_ICONS[settings.icon]}
                label={labels?.settings ?? "Settings"}
                tone="neutral"
                active={settings.href === currentHref}
              />
            ) : null}
            {viewer ? <ViewerMenu viewer={viewer} variant="card" /> : null}
          </div>
        ) : null}
      </nav>
    );
  }

  return (
    <nav
      aria-label="Primary"
      className="wh-glass wh-chrome-bottom fixed inset-x-0 bottom-0 z-40 border-t border-[var(--wh-border)]/70 lg:hidden"
    >
      <ul className="mx-auto flex max-w-[var(--wh-content-max)] items-stretch justify-between px-2 pb-[env(safe-area-inset-bottom)]">
        {PRIMARY_NAVIGATION.map((item) => {
          const Icon = ICONS[item.icon];
          const isActive = item.key === active;
          const isAi = item.key === "ai";
          const content = isAi ? (
            <>
              <TalkButtonDisc className="-mt-5 grid place-items-center" label={labels?.talking ?? "Conversation in progress"}>
                <span
                  className={cn(
                    "relative grid size-12 place-items-center rounded-full text-[var(--wh-primary-foreground)] shadow-[var(--wh-shadow-primary)] ring-4 ring-[var(--wh-background)] transition-transform",
                    isActive ? "scale-105" : "",
                  )}
                  style={{ background: "var(--wh-gradient-primary)" }}
                >
                  <Icon className="size-5" />
                </span>
              </TalkButtonDisc>
              <span>{labelOf(item)}</span>
            </>
          ) : (
            // The other four sit in a soft pill when they're the current
            // area, rather than only the icon and text changing colour —
            // the same "active means a filled shape, not just a tint" the
            // sidebar's own current-item row already uses.
            <span
              className={cn(
                "flex flex-col items-center gap-1 rounded-[var(--wh-radius)] px-3 py-1.5 transition-colors",
                isActive && "bg-[var(--wh-primary-soft)]",
              )}
            >
              <Icon className={cn("size-5", isActive && "fill-[var(--wh-primary-soft)]")} />
              <span>{labelOf(item)}</span>
            </span>
          );
          const tabClass = cn(
            "flex min-h-[var(--wh-tabbar-height)] w-full flex-col items-center justify-center gap-1 px-1 text-[0.6875rem] font-medium transition-colors",
            isActive ? "text-[var(--wh-primary)]" : "text-[var(--wh-foreground-subtle)]",
          );

          return (
            <li key={item.key} className="flex-1">
              {item.key === "more" ? (
                <MoreTabButton className={tabClass} isActive={isActive}>
                  {content}
                </MoreTabButton>
              ) : (
                <Link href={item.href} aria-current={isActive ? "page" : undefined} className={tabClass}>
                  {content}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** One of the five areas in the desktop sidebar: an outline icon and its label, a soft pill when current. */
function SidebarAreaLink({ href, icon: Icon, label, active }: { href: string; icon: ComponentType<{ className?: string }>; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-9 items-center gap-3 rounded-[var(--wh-radius)] px-3 text-sm font-medium transition-colors",
        active
          ? "bg-[var(--wh-primary-soft)] text-[var(--wh-primary)]"
          : "text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] hover:text-[var(--wh-foreground)]",
      )}
    >
      <Icon className="size-5 shrink-0" />
      <span className="min-w-0 flex-1">{label}</span>
    </Link>
  );
}

/**
 * A household row in the desktop sidebar: a small tinted tile in the domain's
 * own colour (rule 3) and its name, compact, a soft pill when current. A long
 * name wraps to a second line rather than ellipsising (rule 11).
 */
function SidebarModuleLink({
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

function NewBadge({ count }: { count: number }) {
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

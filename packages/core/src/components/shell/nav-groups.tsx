import { ChevronDown, House, PiggyBank, Settings, Sparkles, Users } from "lucide-react";
import type { ComponentType } from "react";

import { cn } from "../../lib/cn";
import { currentNavHref } from "../../navigation/current-nav";
import { groupSecondaryNavigation, type SecondaryNavGroup, type SecondaryNavItem } from "../../navigation/secondary-navigation";
import { IconTile, type IconTone } from "../ui/icon-tile";
import { NewBadge, SECONDARY_ICONS, SidebarLink, SidebarModuleLink } from "./nav-links";
import { Submenu } from "./submenu";

/**
 * The household menu as submenus, in the desktop sidebar and the phone's
 * drawer alike: the whole heading row opens and shuts its group. A group with
 * one thing in it for this viewer is that thing's own link, never a submenu of
 * one. Which are open: `navigation/menu-groups.ts`.
 */

const GROUP_LOOK: Record<SecondaryNavGroup, { icon: ComponentType<{ className?: string }>; tone: IconTone }> = {
  family: { icon: Users, tone: "people" },
  home: { icon: House, tone: "home" },
  money: { icon: PiggyBank, tone: "money" },
  ai: { icon: Sparkles, tone: "ai" },
  manage: { icon: Settings, tone: "neutral" },
};

const CHEVRON = (
  <ChevronDown
    aria-hidden
    className="size-4 shrink-0 text-[var(--wh-foreground-subtle)] transition-transform duration-200 group-aria-expanded:rotate-180 motion-reduce:transition-none"
  />
);

export function NavGroups({
  items,
  pathname,
  labels,
  size = "sm",
  onNavigate,
}: {
  /** Already filtered for this viewer. */
  items: readonly SecondaryNavItem[];
  pathname?: string;
  labels?: Partial<Record<SecondaryNavGroup, string>>;
  /** "lg" for touch, in the drawer. */
  size?: "sm" | "lg";
  onNavigate?: () => void;
}) {
  const currentHref = currentNavHref(pathname, items);

  const link = (item: SecondaryNavItem) => {
    const shared = { href: item.href, icon: SECONDARY_ICONS[item.icon], label: item.label, tone: item.tone, badge: item.badge, active: item.href === currentHref };
    return size === "lg" ? <SidebarLink {...shared} size="lg" onClick={onNavigate} /> : <SidebarModuleLink {...shared} />;
  };

  // Shut with the current page inside (`data-here`), the heading wears the current pill.
  const headingClass = cn(
    "group flex w-full cursor-pointer items-center rounded-[var(--wh-radius-sm)] text-start font-semibold text-[var(--wh-foreground)] transition-colors hover:bg-[var(--wh-surface-muted)]",
    "data-here:aria-[expanded=false]:bg-[var(--wh-primary-soft)] data-here:aria-[expanded=false]:text-[var(--wh-primary)]",
    size === "lg" ? "min-h-12 gap-3 px-[0.8125rem] text-sm" : "min-h-10 gap-2.5 px-2 text-[0.8125rem] leading-snug",
  );

  return (
    <ul className="space-y-0.5">
      {groupSecondaryNavigation(items, labels).map((section) => {
        const [only] = section.items;
        if (section.items.length === 1 && only) return <li key={section.group}>{link(only)}</li>;
        const { icon, tone } = GROUP_LOOK[section.group];
        const fresh = section.items.reduce((sum, item) => sum + (item.badge ?? 0), 0);
        const here = section.items.some((item) => item.href === currentHref) ? currentHref : undefined;
        return (
          <Submenu
            key={section.group}
            group={section.group}
            label={section.label}
            icon={<IconTile icon={icon} tone={tone} size="sm" className={size === "sm" ? "size-7 [&>svg]:size-3.5" : undefined} />}
            currentHref={here}
            badge={fresh > 0 ? <NewBadge count={fresh} /> : undefined}
            chevron={CHEVRON}
            headingClass={headingClass}
          >
            {section.items.map((item) => (
              <li key={item.key}>{link(item)}</li>
            ))}
          </Submenu>
        );
      })}
    </ul>
  );
}

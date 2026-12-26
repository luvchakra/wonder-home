import type { Permission } from "../identity/permissions";

/**
 * The household domains, as the desktop sidebar and the More screen list them.
 *
 * These are never in the phone's bottom bar (design/UI-UX-REQUIREMENTS-v3.md §4:
 * "do not put every household domain in bottom navigation"). Each carries the
 * permission that unlocks it, and a screen filters the list through the
 * member's personal view before rendering — which is presentation; the pages
 * and the API check again.
 */
export type SecondaryNavKey =
  | "responsibilities"
  | "school"
  | "groceries"
  | "meals"
  | "bills"
  | "househelper"
  | "upkeep"
  | "health"
  | "certification"
  | "homesend"
  | "places"
  | "chat"
  | "settings";

export type SecondaryNavItem = {
  key: SecondaryNavKey;
  label: string;
  href: string;
  /** Sub-paths of `href` that are not this item's (see current-nav.ts). */
  excludes?: readonly string[];
  /** Lucide icon name, resolved by the rendering component. */
  icon:
    | "list-checks"
    | "graduation-cap"
    | "shopping-basket"
    | "utensils"
    | "wallet"
    | "hand-heart"
    | "wrench"
    | "heart-pulse"
    | "badge-check"
    | "send"
    | "map-pin"
    | "message-circle"
    | "user-round-cog";
  tone: "primary" | "school" | "money" | "meals" | "care" | "home" | "people" | "ai" | "health" | "neutral";
  /** One line of purpose, shown as the card subtitle. */
  purpose: string;
  /** Any one of these unlocks the item; null means everyone. */
  requires: readonly Permission[] | null;
  /** Hidden from a child's view even when no permission is involved. */
  adultOnly?: boolean;
  /** Which submenu this item sits in, and its section on the More page. */
  group: SecondaryNavGroup;
  /** A count worth a glance beside the label. */
  badge?: number;
};

/**
 * The menu's submenus and the More page's sections, in display order. Four
 * domain groups: food and the home are one, and bills and health have their own
 * since the groups fold shut (owner, 2026-12-26), because nobody looks for a
 * bill behind "Home & Food". Notifications is not listed (the bell is its door), and Manage holds
 * only Settings — the app and household level, reached from the sidebar's foot
 * and the account menu. Anything personal lives on Profile (`/settings/profile`),
 * whose door is the avatar menu (the owner's 2026-10-29 split).
 */
export const SECONDARY_GROUP_ORDER = ["family", "home", "money", "ai", "manage"] as const;
export type SecondaryNavGroup = (typeof SECONDARY_GROUP_ORDER)[number];

export const SECONDARY_GROUP_LABELS: Record<SecondaryNavGroup, string> = {
  family: "Family & People",
  home: "Home & Food",
  money: "Money & Health",
  ai: "Smart tools",
  manage: "Manage",
};

export const SECONDARY_NAVIGATION: readonly SecondaryNavItem[] = [
  { key: "responsibilities", label: "Responsibilities", href: "/household/responsibilities", icon: "list-checks", tone: "primary", purpose: "Clear roles, less chaos", requires: null, adultOnly: true, group: "family" },
  { key: "school", label: "Kids & School", href: "/school", icon: "graduation-cap", tone: "school", purpose: "All school info in one place", requires: ["school.view_own", "school.manage"], group: "family" },
  { key: "chat", label: "FamilyChat", href: "/chat", icon: "message-circle", tone: "people", purpose: "Talk it over, with the thing itself attached", requires: null, group: "family" },
  { key: "househelper", label: "Househelper", href: "/househelper", icon: "hand-heart", tone: "people", purpose: "Support that works", requires: null, adultOnly: true, group: "family" },
  { key: "groceries", label: "Groceries", href: "/groceries", icon: "shopping-basket", tone: "care", purpose: "Always be stocked", requires: null, adultOnly: true, group: "home" },
  { key: "meals", label: "Meals & Recipes", href: "/meals", icon: "utensils", tone: "meals", purpose: "Plan, cook, enjoy", requires: null, group: "home" },
  { key: "upkeep", label: "Home & Upkeep", href: "/household/home", icon: "wrench", tone: "home", purpose: "A well-kept home", requires: null, adultOnly: true, group: "home" },
  { key: "bills", label: "Bills & Finance", href: "/bills", icon: "wallet", tone: "money", purpose: "Stay on top", requires: ["finance.view"], group: "money" },
  { key: "health", label: "Health & Fitness", href: "/health", icon: "heart-pulse", tone: "health", purpose: "Stay on top, without keeping track of it all", requires: null, adultOnly: true, group: "money" },
  { key: "certification", label: "HomeBrain", href: "/certification", icon: "badge-check", tone: "ai", purpose: "Your home, understood", requires: null, adultOnly: true, group: "ai" },
  { key: "homesend", label: "HomeSend", href: "/home-send", icon: "send", tone: "ai", purpose: "Send WonderHome anything", requires: null, adultOnly: true, group: "ai" },
  { key: "places", label: "HomePlaces", href: "/places", icon: "map-pin", tone: "ai", purpose: "Places your family likes", requires: null, group: "ai" },
  { key: "settings", label: "Settings", href: "/settings", excludes: ["/settings/profile"], icon: "user-round-cog", tone: "neutral", purpose: "The app, the assistant and your household", requires: null, group: "manage" },
] as const;

/**
 * Buckets an already-filtered, already-permission-checked item list into its
 * labelled sections, in `SECONDARY_GROUP_ORDER`, dropping any section that
 * has nothing in it for this viewer — the sidebar, the nav drawer and the More
 * page all read this rather than each grouping the flat list their own way, so they
 * can never drift apart on which item lives in which section.
 */
export function groupSecondaryNavigation(
  items: readonly SecondaryNavItem[],
  /** The section names in the viewer's language (story 22-004); English where absent. */
  labels: Partial<Record<SecondaryNavGroup, string>> = {},
): { group: SecondaryNavGroup; label: string; items: SecondaryNavItem[] }[] {
  return SECONDARY_GROUP_ORDER.map((group) => ({
    group,
    label: labels[group] ?? SECONDARY_GROUP_LABELS[group],
    items: items.filter((item) => item.group === group),
  })).filter((section) => section.items.length > 0);
}

export type Viewer = { permissions: readonly Permission[]; tone: "adult" | "child" | "helper" };

/** The items this viewer may be offered. Presentation only — see above. */
export function secondaryNavigationFor(viewer: Viewer): SecondaryNavItem[] {
  return SECONDARY_NAVIGATION.filter((item) => {
    if (item.adultOnly && viewer.tone === "child") return false;
    if (item.requires && !item.requires.some((permission) => viewer.permissions.includes(permission))) return false;
    return true;
  });
}

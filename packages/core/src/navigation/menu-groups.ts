/**
 * Which submenus of the household menu are open (owner, 2026-12-26: menus and
 * submenus rather than one full list).
 *
 * The submenu holding the current page is open by itself, so a person always
 * sees where they are. Any other is shut until opened, and one somebody opened
 * stays open as they move about and on their next visit. Shutting the current
 * one lasts while they stay on that page; the next page opens its own again.
 */
export type MenuChoices = Readonly<Record<string, string>>;

const OPEN = "open";
const shutOn = (href: string) => `shut:${href}`;

/** `currentHref` is the current page's menu href when it is in this group, otherwise undefined. */
export function isGroupOpen(choices: MenuChoices, group: string, currentHref?: string): boolean {
  if (currentHref !== undefined) return choices[group] !== shutOn(currentHref);
  return choices[group] === OPEN;
}

export function toggleGroup(choices: MenuChoices, group: string, currentHref?: string): MenuChoices {
  const { [group]: _was, ...rest } = choices;
  if (!isGroupOpen(choices, group, currentHref)) return { ...rest, [group]: OPEN };
  return currentHref === undefined ? rest : { ...rest, [group]: shutOn(currentHref) };
}

/** What the browser kept, or nothing when it is missing or not ours. */
export function parseChoices(raw: string | null): MenuChoices {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

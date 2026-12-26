# The household menu as submenus (00-017)

**Asked (owner, 2026-12-26):** "Instead of showing the full list of menus, why don't you show menus and submenus and group the common ones together", easy and intuitive to open and close.

## What changed
- The sidebar on a computer and the menu on a phone show four groups in place of twelve rows: Family & People, Home & Food, Money & Health, Smart tools. Tapping anywhere on a heading opens or shuts it.
- Bills & Finance and Health & Fitness moved out of Home & Food into the new **Money & Health**: once groups are shut, nobody would look for a bill behind "Home & Food". The More page follows the same groups.
- The group with the current page opens by itself. A group a person opens stays open on other pages and on the next visit, on that browser. A shut group holding the current page is highlighted.
- Opening the last group in a short window scrolls it into view. A group with one thing in it (common for a child) is a plain link.

## Code
`shell/nav-groups.tsx` (the groups, drawn on the server), `shell/submenu.tsx` (the one part that runs in the browser), `shell/nav-links.tsx` (link rows, moved out of `primary-nav.tsx`), `navigation/menu-groups.ts` (which are open), `navigation/secondary-navigation.ts` (the groups), `nav.group.money` in eight languages.

## Verified
Typecheck, import-boundary lint, navigation, shell and i18n unit tests, a production build. In Chromium on an uncommitted preview page: 1280x720, 1280x560 and 360x740, as an adult and a child, no sideways overflow and no console errors.

First-load JavaScript grew by about 0.6 KB a page (the open and close code; the icons and the list stay on the server). Four pages already sat at their cap (`/`, `/bills`, `/home-send`, `/meals`), so only those caps were re-measured in `perf/bundle-budget.json`.

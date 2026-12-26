"use client";

import { useId, useRef, useSyncExternalStore, type ReactNode } from "react";

import { isGroupOpen, parseChoices, toggleGroup } from "../../navigation/menu-groups";

/**
 * One submenu's heading and its folding body: the only part of the menu that
 * runs in the browser. Its icon, badge, styling and links arrive already drawn
 * (`nav-groups.tsx`), so the icon set and the menu's list stay on the server.
 */

const KEY = "wh-menu-groups";
const listeners = new Set<() => void>();
/** Holds the choices for this visit too, for a browser that refuses storage. */
let kept: string | null | undefined;

function read(): string | null {
  if (kept === undefined) {
    try {
      kept = window.localStorage.getItem(KEY);
    } catch {
      kept = null;
    }
  }
  return kept;
}

function write(raw: string) {
  kept = raw;
  try {
    window.localStorage.setItem(KEY, raw);
  } catch {
    // Remembered for this visit only.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function Submenu({
  group,
  label,
  icon,
  currentHref,
  badge,
  chevron,
  headingClass,
  children,
}: {
  group: string;
  label: string;
  icon: ReactNode;
  /** The current page's menu href, when it is in this group. */
  currentHref?: string;
  /** What is new inside, shown on the heading only while it is shut. */
  badge?: ReactNode;
  chevron: ReactNode;
  headingClass: string;
  children: ReactNode;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const open = isGroupOpen(parseChoices(raw), group, currentHref);

  const toggle = () => {
    write(JSON.stringify(toggleGroup(parseChoices(read()), group, currentHref)));
    // Opened at the foot of a short window, it would unfold out of sight.
    if (!open) setTimeout(() => row.current?.scrollIntoView({ block: "nearest" }), 220);
  };

  return (
    <li ref={row}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        data-here={currentHref === undefined ? undefined : ""}
        className={headingClass}
      >
        {icon}
        <span className="min-w-0 flex-1 break-words">{label}</span>
        {open ? null : badge}
        {chevron}
      </button>
      {/* Shut is `invisible` as well as folded, so its links leave the tab order and a screen reader. */}
      <div
        className={`grid transition-[grid-template-rows,visibility] duration-200 motion-reduce:transition-none ${open ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]"}`}
      >
        <ul id={id} aria-label={label} className="ms-[1.375rem] min-h-0 space-y-px overflow-hidden border-s border-[var(--wh-border)] ps-2">
          {children}
        </ul>
      </div>
    </li>
  );
}

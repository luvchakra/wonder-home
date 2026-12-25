"use client";

import { useEffect } from "react";

/**
 * Opens a folded card when the URL points at it (`#add`), then scrolls to it —
 * a closed `<details>` hides its anchor. The target itself is opened when it is
 * a fold, and so is every `<details>` that contains it, so a hash that lands
 * inside a collapsed section (e.g. `#playbook` inside the Manage household card)
 * still reveals it. It then focuses the setting and flashes it briefly (settings search lands here).
 */
const FOCUSABLE = "input:not([type=hidden]), select, textarea, button[role=switch], [role=switch]";

/** How long a page may take to stream in the part the link names. */
const ARRIVES_WITHIN = 15_000;

/** The element the hash names, once it is in its place: the page streams in, and a copy still waiting in React's hidden buffer (`S:0`) is about to move. */
function named(): HTMLElement | null {
  const id = window.location.hash.slice(1);
  if (!id) return null;
  return [...document.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`)].find((node) => !node.closest('div[hidden][id^="S:"]')) ?? null;
}

export function OpenOnHash() {
  useEffect(() => {
    let arriving: MutationObserver | null = null;
    let giveUp = 0;
    const settled = () => {
      arriving?.disconnect();
      arriving = null;
      window.clearTimeout(giveUp);
    };
    const open = () => {
      settled();
      if (!window.location.hash) return;
      const target = named();
      if (!target) {
        // This can run before the rest of the page has come: look again as it does.
        arriving = new MutationObserver(() => {
          if (named()) open();
        });
        arriving.observe(document.body, { childList: true, subtree: true });
        giveUp = window.setTimeout(settled, ARRIVES_WITHIN);
        return;
      }
      let node: HTMLElement | null = target;
      while (node) {
        if (node instanceof HTMLDetailsElement && !node.open) node.open = true;
        node = node.parentElement;
      }
      target.scrollIntoView({ block: "center" });
      // A setting reached from search: focus the control (not a fold, whose summary needs no
      // focus) and flash the row so the eye finds it.
      const control = target instanceof HTMLDetailsElement ? null : target.matches(FOCUSABLE) ? target : target.querySelector<HTMLElement>(FOCUSABLE);
      if (control && !control.hasAttribute("disabled")) control.focus({ preventScroll: true });
      target.setAttribute("data-hash-flash", "");
      window.setTimeout(() => target.removeAttribute("data-hash-flash"), 2200);
    };
    open();
    window.addEventListener("hashchange", open);
    // A `Link` to a fold on this same page changes the address without a `hashchange`, so "Add pet"
    // scrolled to a closed card (2026-12-25). Look once the address has changed.
    let tapped = 0;
    const onTap = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href*='#']") : null;
      if (!link || !link.hash || link.pathname !== window.location.pathname) return;
      window.clearTimeout(tapped);
      const until = Date.now() + 2_000;
      const look = () => {
        if (window.location.hash === link.hash) open();
        else if (Date.now() < until) tapped = window.setTimeout(look, 50);
      };
      tapped = window.setTimeout(look, 0);
    };
    document.addEventListener("click", onTap);
    return () => {
      settled();
      window.clearTimeout(tapped);
      window.removeEventListener("hashchange", open);
      document.removeEventListener("click", onTap);
    };
  }, []);
  return null;
}

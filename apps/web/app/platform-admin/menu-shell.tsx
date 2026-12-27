"use client";

import { ArrowLeft, Bot, CreditCard, Gauge, KeyRound, LayoutDashboard, LayoutTemplate, Link2, Menu, MessageSquareHeart, Palette, Plug, ShieldCheck, SlidersHorizontal, Users, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "@wonderhome/core/ui/quiet-link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

import { IconTile } from "@wonderhome/core/ui/icon-tile";

import { BACK_TO_APP_HREF, currentPlatformHref, groupedMenu, type PlatformMenuIcon, type PlatformMenuItem } from "./menu";

export const ICONS: Record<PlatformMenuIcon, LucideIcon> = {
  overview: LayoutDashboard,
  households: Users,
  feedback: MessageSquareHeart,
  plans: CreditCard,
  performance: Gauge,
  ai: Bot,
  integrations: Plug,
  configuration: SlidersHorizontal,
  secrets: KeyRound,
  careers: Link2,
  landing: LayoutTemplate,
  branding: Palette,
  security: ShieldCheck,
};

export function Row({ href, label, icon: Icon, tone, current, onNavigate }: {
  href: string;
  label: string;
  icon: LucideIcon;
  tone: PlatformMenuItem["tone"];
  current: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-11 items-center gap-3 rounded-[var(--wh-radius-sm)] border-l-[3px] px-2.5 text-sm font-medium transition-colors ${
        current
          ? "border-[var(--wh-primary)] bg-[var(--wh-primary-soft)] text-[var(--wh-primary)]"
          : "border-transparent text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] hover:text-[var(--wh-foreground)]"
      }`}
    >
      <IconTile icon={Icon} tone={tone} size="sm" />
      <span>{label}</span>
    </Link>
  );
}

export function MenuBody({ items, role, onNavigate }: { items: readonly PlatformMenuItem[]; role: string; onNavigate?: () => void }) {
  const current = currentPlatformHref(usePathname(), items);
  return (
    <div className="flex h-full flex-col gap-4">
      <Row href={BACK_TO_APP_HREF} label="Back to WonderHome" icon={ArrowLeft} tone="primary" current={false} onNavigate={onNavigate} />
      <div className="px-3">
        <p className="text-base font-semibold tracking-tight">Platform admin</p>
        <p className="text-xs text-[var(--wh-foreground-muted)]">Signed in as {role}</p>
      </div>
      <nav aria-label="Platform admin sections" className="space-y-4">
        {groupedMenu(items).map(({ group, items: rows }) => (
          <div key={group ?? "top"} className="space-y-1">
            {group ? <p className="px-3 text-[0.6875rem] font-semibold tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{group}</p> : null}
            <ul className="space-y-1">
              {rows.map((item) => (
                <li key={item.href}>
                  <Row href={item.href} label={item.label} icon={ICONS[item.icon]} tone={item.tone} current={item.href === current} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

const MenuDrawer = dynamic(() => import("./menu-drawer"), { ssr: false });

/** The platform-admin frame: a left sidebar on desktop, a hamburger drawer on a phone. */
export function PlatformMenuShell({ items, role, children }: { items: readonly PlatformMenuItem[]; role: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // The drawer's code (Radix Dialog) arrives on the first tap, not with the page.
  const [opened, setOpened] = useState(false);
  return (
    <div className="lg:flex lg:min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 overflow-y-auto border-r border-[var(--wh-border)] bg-[var(--wh-surface)] px-3 py-5 lg:block">
        <MenuBody items={items} role={role} />
      </aside>

      <div className="flex items-center gap-2 border-b border-[var(--wh-border)] bg-[var(--wh-surface)] px-2 lg:hidden">
        <button
          type="button"
          aria-label="Open menu"
          aria-haspopup="dialog"
          onClick={() => {
            setOpened(true);
            setOpen(true);
          }}
          className="grid size-11 shrink-0 place-items-center rounded-full text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)]"
        >
          <Menu className="size-5" />
        </button>
        <span className="text-sm font-semibold">Platform admin</span>
      </div>

      {opened ? <MenuDrawer open={open} onOpenChange={setOpen} items={items} role={role} /> : null}

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

import { Baby, Bell, BookOpen, Bot, ChevronDown, ChevronRight, FileClock, GraduationCap, HandHelping, House, ListChecks, MapPin, MessageSquareText, PawPrint, Plug, ShieldCheck, Shirt, ShoppingBasket, Users, UtensilsCrossed, Wallet, Wand2, type LucideIcon } from "lucide-react";

import { fullAddress, loadHouseholdAddress } from "@wonderhome/core/household/address";
import { assessSetup } from "@wonderhome/core/household/setup";
import { ownSlugs } from "@wonderhome/core/household/own-outcome-key";
import { loadSetupFacts } from "@wonderhome/core/household/setup-repository";
import { reachesBackup } from "@wonderhome/core/notifications/backup-wait";
import { listIntegrations } from "@wonderhome/core/integrations/repository";
import { asAutonomyMode, type AutonomyMode } from "@wonderhome/core/household/autonomy";
import Link from "@wonderhome/core/ui/quiet-link";
import { UNDERSTOOD_SHAPES } from "@wonderhome/core/household/configuration-intent";

import { Card } from "@wonderhome/core/ui/card";
import { IconTile, type IconTone } from "@wonderhome/core/ui/icon-tile";
import { Badge, PillLink } from "@wonderhome/core/ui/pill";
import { SectionHeader } from "@wonderhome/core/ui/section-header";
import { SetupProgressCard } from "@wonderhome/core/ui/setup-progress";
import { EmptyState } from "@wonderhome/core/ui/states";

import { applyConfigurationAction, previewConfigurationAction, savePlaybookAction, savePolicyAction } from "../../(auth)/configuration-actions";
import { PlaybookForm, PolicyForm, TeachForm } from "../../_components/config-forms";
import { PlaybookRowControls, PolicyRowControls } from "../../_components/playbook-controls";
import { WRITTEN_POLICY_CATEGORY } from "@wonderhome/core/household/spending-limit";
import { configFormLabels, playbookControlLabels, policyCategoryWords } from "../../_lib/manage-labels";
import { groupByArea } from "../../_lib/responsibility-groups";
import type { Session } from "../../_lib/session";
import { localizeSetup, setupProgressLabels } from "../../_lib/setup-labels";

type PlaybookRow = { id: string; outcome_key: string; name: string; outcome_definition: string; escalation: { afterHours?: number } | null; active: boolean };
/** Each playbook area's tile: its own icon, in its domain's colour (principle 3). */
const AREA_TILE: Record<string, { icon: LucideIcon; tone: IconTone }> = {
  pets: { icon: PawPrint, tone: "care" },
  kids: { icon: Baby, tone: "school" },
  school: { icon: GraduationCap, tone: "school" },
  finance: { icon: Wallet, tone: "money" },
  home: { icon: House, tone: "home" },
  household: { icon: HandHelping, tone: "people" },
  groceries: { icon: ShoppingBasket, tone: "meals" },
  meals: { icon: UtensilsCrossed, tone: "meals" },
  laundry: { icon: Shirt, tone: "home" },
};

type PolicyRow = { id: string; category: string; name: string; active: boolean; rule: { limitMinor?: number; note?: string; condition?: { kind: "member_type"; memberType: string } | { kind: "hour_range"; startHour: number; endHour: number } } | null };
type Named = { id: string; name: string; setupName: string | null };
type ResponsibilityRow = { ai_mode: AutonomyMode; outcome_key: string; primary_member_id: string | null };

/**
 * The household's side of Settings (requirements §21, design/UI-SIMPLIFICATION-v1.md
 * M5 and M6), for Admins — the page checks `household.manage` before rendering it.
 * What Manage Household and the setup walk-through held: where setup stands,
 * the household's own links, then the playbook, policies, AI autonomy and
 * teaching WonderHome, each with its add form beside its list.
 */
export async function ManageSection({ session }: { session: Session }) {
  const { supabase, membership, locale } = session;
  const { t } = locale;
  const householdId = membership.household.id;

  const [{ count: memberCount }, playbook, policies, responsibilities, integrations, setupFacts, address, children, pets] = await Promise.all([
    supabase.from("household_members").select("id", { count: "exact", head: true }).eq("household_id", householdId).eq("status", "active"),
    supabase.from("playbook_items").select("id, outcome_key, name, outcome_definition, escalation, active").eq("household_id", householdId).order("name"),
    // Only the limits people write here. Every other row is one of WonderHome's own settings, edited on its own screen (rule 23).
    supabase.from("policies").select("id, category, name, active, rule").eq("household_id", householdId).eq("category", WRITTEN_POLICY_CATEGORY).eq("active", true).order("name"),
    supabase.from("responsibilities").select("ai_mode, outcome_key, primary_member_id").eq("household_id", householdId),
    listIntegrations(supabase, householdId).catch(() => []),
    loadSetupFacts(supabase, membership.household).catch(() => null),
    loadHouseholdAddress(supabase, householdId).catch(() => null),
    supabase.from("household_members").select("id, name:display_name, setupName:setup_name").eq("household_id", householdId).eq("member_type", "child").eq("status", "active").limit(50),
    supabase.from("pets").select("id, name, setupName:setup_name").eq("household_id", householdId).eq("active", true).limit(100),
  ]);
  const setup = setupFacts ? localizeSetup(assessSetup(setupFacts), t) : null;
  const controlLabels = playbookControlLabels(t, membership.locale?.household.currency ?? undefined);
  const formLabels = configFormLabels(t, membership.locale?.household.currency ?? undefined);

  const items = (playbook.data as PlaybookRow[] | null) ?? [];
  const rules = (policies.data as PolicyRow[] | null) ?? [];
  // Where a child owns it, the backup is already the one reminded: there is nobody further to tell.
  const childIds = new Set((children.data ?? []).map((child) => child.id as string));
  const childOwned = new Set(((responsibilities.data as ResponsibilityRow[] | null) ?? []).filter((row) => row.primary_member_id && childIds.has(row.primary_member_id)).map((row) => row.outcome_key));
  const slugs = {
    children: [...ownSlugs((children.data ?? []) as Named[]).values()],
    pets: [...ownSlugs((pets.data ?? []) as Named[]).values()],
  };
  const modes = ((responsibilities.data as ResponsibilityRow[] | null) ?? []).map((row) => asAutonomyMode(row.ai_mode));
  const modeCounts = (["prepare", "execute"] as const).map((mode) => ({ mode, count: modes.filter((m) => m === mode).length }));
  const attention = integrations.filter((integration) => integration.needsAttention).length;

  type SectionLink = { href: string; icon: typeof Users; tone: IconTone; title: string; meta: string; badge?: { label: string; tone: "attention" | "handled" | "neutral" } };
  const link = {
    setup: { href: "/onboarding", icon: Wand2, tone: "primary", title: t("manage.section.setup"), meta: t("manage.section.setupMeta") },
    address: { href: "#address", icon: MapPin, tone: "home", title: t("manage.section.address"), meta: (address ? fullAddress(address) : null) ?? t("manage.section.addressMeta") },
    members: { href: "/family", icon: Users, tone: "people", title: t("manage.section.members"), meta: t("manage.section.membersMeta", { count: memberCount ?? 0 }) },
    responsibilities: { href: "/household/responsibilities", icon: ListChecks, tone: "primary", title: t("nav.item.responsibilities"), meta: t("manage.section.responsibilitiesMeta", { count: modes.length }) },
    playbook: { href: "#playbook", icon: BookOpen, tone: "home", title: t("manage.section.playbook"), meta: t("manage.section.playbookMeta", { count: items.filter((i) => i.active).length }) },
    policies: { href: "#policies", icon: ShieldCheck, tone: "money", title: t("manage.section.policies"), meta: t("manage.section.policiesMeta", { count: rules.length }) },
    teach: { href: "#teach", icon: MessageSquareText, tone: "ai", title: t("settingsHome.teach"), meta: t("manage.setup.teach.purpose") },
    autonomy: { href: "#autonomy", icon: Bot, tone: "ai", title: t("manage.section.autonomy"), meta: (["prepare", "execute"] as const).map((mode) => t(`manage.mode.${mode}`)).join(" · ") },
    notifications: { href: "/settings/notifications#household", icon: Bell, tone: "attention", title: t("manage.section.notifications"), meta: t("manage.section.notificationsMeta") },
    integrations: { href: "/settings/connections", icon: Plug, tone: "care", title: t("connectionsPage.title"), meta: t("manage.section.integrationsMeta", { count: integrations.length }), badge: attention > 0 ? { label: t("manage.section.needYou", { count: attention }), tone: "attention" } : undefined },
    activity: { href: "#activity", icon: FileClock, tone: "neutral", title: t("manage.section.activity"), meta: t("manage.section.activityMeta") },
  } satisfies Record<string, SectionLink>;
  // Grouped by what the reader is deciding (principle 17, the owner 2026-10-26). "How the home runs" lists
  // the sections below in the order they appear. The setup card above already opens the walk-through, so its
  // row shows only when that card can't (principle 14).
  const groups: { id: string; title: string; links: SectionLink[] }[] = [
    { id: "household", title: t("manage.group.household"), links: [...(setup ? [] : [link.setup]), link.members, link.address] },
    { id: "running", title: t("manage.group.running"), links: [link.responsibilities, link.playbook, link.policies, link.autonomy, link.teach] },
    { id: "notifications", title: t("manage.group.notifications"), links: [link.notifications] },
    { id: "records", title: t("manage.group.records"), links: [link.integrations, link.activity] },
  ];

  return (
    <>

        {setup ? <SetupProgressCard assessment={setup} variant="full" labels={setupProgressLabels(setup, t)} /> : null}

        {groups.map((group) => (
          <section key={group.id} id={`manage-${group.id}`}>
            <SectionHeader title={group.title} />
            <Card className="p-2">
              <ul className="divide-y divide-[var(--wh-border)]">
                {group.links.map((section) => (
                  <li key={section.href}>
                    <Link href={section.href} className="flex min-h-14 items-center gap-3 rounded-[var(--wh-radius-sm)] px-2 py-2.5 transition-colors hover:bg-[var(--wh-surface-muted)]">
                      <IconTile icon={section.icon} tone={section.tone} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{section.title}</span>
                        <span className="block text-xs text-[var(--wh-foreground-subtle)]">{section.meta}</span>
                      </span>
                      {section.badge ? <Badge tone={section.badge.tone}>{section.badge.label}</Badge> : null}
                      <ChevronRight aria-hidden className="size-4 text-[var(--wh-foreground-subtle)]" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))}

        <section id="playbook">
          <SectionHeader title={t("manage.section.playbook")} count={items.length} />
          {items.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              tone="home"
              title={t("manage.playbook.emptyTitle")}
              description={t("manage.playbook.emptyLede")}
              action={<PillLink href="#add-playbook" tone="primary">{t("manage.playbook.write")}</PillLink>}
            />
          ) : (
            // Grouped by area, each a folded card (the owner, 2026-10-26): 28 outcomes in one list was a wall.
            <div className="space-y-2">
              {groupByArea(items, t)
                .sort((a, b) => a.ownerName.localeCompare(b.ownerName))
                .map((group) => {
                  const tile = AREA_TILE[group.area] ?? { icon: BookOpen, tone: "home" as IconTone };
                  return (
                    <details key={group.area} className="group rounded-[var(--wh-radius)] border border-[var(--wh-border)] bg-[var(--wh-surface)]">
                      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-3 py-2 [&::-webkit-details-marker]:hidden">
                        <IconTile icon={tile.icon} tone={tile.tone} size="sm" />
                        <span className="min-w-0 flex-1 text-sm font-semibold break-words">
                          {group.ownerName} <span className="font-normal whitespace-nowrap text-[var(--wh-foreground-subtle)]">· {group.rows.length}</span>
                        </span>
                        <ChevronDown aria-hidden className="size-4 shrink-0 text-[var(--wh-foreground-subtle)] transition-transform group-open:rotate-180" />
                      </summary>
                      <ul className="divide-y divide-[var(--wh-border)] border-t border-[var(--wh-border)] px-1">
                        {group.rows.map((item) => (
                          <li key={item.id} className="flex items-start gap-3 px-2 py-3">
                            <IconTile icon={tile.icon} tone={tile.tone} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium">{item.name}{!item.active ? <Badge className="ms-2">{t("manage.playbook.paused")}</Badge> : null}</p>
                              <p className="text-xs text-[var(--wh-foreground-muted)]">{item.outcome_definition}</p>
                            </div>
                            <PlaybookRowControls
                              householdId={householdId}
                              active={item.active}
                              labels={controlLabels}
                              item={{
                                outcomeKey: item.outcome_key,
                                name: item.name,
                                outcomeDefinition: item.outcome_definition,
                                reachesBackup: reachesBackup(item.outcome_key, slugs) && !childOwned.has(item.outcome_key),
                                escalateAfterHours: item.escalation?.afterHours ?? null,
                              }}
                            />
                          </li>
                        ))}
                      </ul>
                    </details>
                  );
                })}
            </div>
          )}
          <div id="add-playbook" className="mt-3 scroll-mt-20">
            <PlaybookForm action={savePlaybookAction} householdId={householdId} labels={formLabels} />
          </div>
        </section>

        <section id="policies">
          <SectionHeader title={t("manage.section.policies")} count={rules.length} />
          {rules.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              tone="money"
              title={t("manage.policies.emptyTitle")}
              description={t("manage.policies.emptyLede")}
              action={<PillLink href="#add-policy" tone="primary">{t("manage.policies.set")}</PillLink>}
            />
          ) : (
            <Card className="p-2">
              <ul className="divide-y divide-[var(--wh-border)]">
                {rules.map((rule) => (
                  <li key={rule.id} className="flex items-center gap-3 px-2 py-3">
                    <IconTile icon={ShieldCheck} tone="money" size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium break-words">{rule.name}</p>
                      <Badge className="mt-1">{policyCategoryWords(rule.category, t)}</Badge>
                    </div>
                    <PolicyRowControls
                      householdId={householdId}
                      policyId={rule.id}
                      labels={controlLabels}
                      policy={{
                        category: rule.category,
                        name: rule.name,
                        limit: typeof rule.rule?.limitMinor === "number" ? rule.rule.limitMinor / 100 : null,
                        note: rule.rule?.note ?? null,
                        conditionStartHour: rule.rule?.condition?.kind === "hour_range" ? rule.rule.condition.startHour : null,
                        conditionEndHour: rule.rule?.condition?.kind === "hour_range" ? rule.rule.condition.endHour : null,
                      }}
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <div id="add-policy" className="mt-3 scroll-mt-20">
            <PolicyForm action={savePolicyAction} householdId={householdId} labels={formLabels} />
          </div>
        </section>

        <section id="autonomy">
          <SectionHeader title={t("manage.section.autonomy")} />
          <div className="grid gap-2 sm:grid-cols-2">
            {modeCounts.map(({ mode, count }) => (
              <Link key={mode} href="/household/responsibilities" className="block rounded-[var(--wh-radius)] transition-colors hover:bg-[var(--wh-surface-muted)]">
                <Card className="flex items-start gap-3 p-3.5">
                  <IconTile icon={Bot} tone={mode === "execute" ? "ai" : "primary"} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{t(`manage.mode.${mode}`)}</p>
                    <p className="text-xs text-[var(--wh-foreground-muted)]">{t(`manage.modeDescription.${mode}`)}</p>
                  </div>
                  <Badge tone={count > 0 ? "handled" : "neutral"}>{count}</Badge>
                </Card>
              </Link>
            ))}
          </div>
          <p className="mt-2 text-xs text-[var(--wh-foreground-subtle)]">{t("manage.autonomy.note")}</p>
        </section>

        <section id="teach" className="scroll-mt-20">
          <SectionHeader title={t("settingsHome.teach")} />
          <Card className="space-y-3 p-4">
            <p className="text-sm text-[var(--wh-foreground-muted)]">{t("manage.setup.teach.purpose")}</p>
            <TeachForm preview={previewConfigurationAction} apply={applyConfigurationAction} householdId={householdId} shapes={[...UNDERSTOOD_SHAPES]} labels={formLabels} />
          </Card>
        </section>
    </>
  );
}

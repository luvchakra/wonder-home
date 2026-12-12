import type { TranslationKey } from "@wonderhome/core/i18n/translate";
import { Archive, BellRing, Bot, Clock, Gauge, HeartPulse, Hourglass, Mail, MessageCircleQuestion, Mic, ShieldCheck, Sparkles, Wallet } from "lucide-react";
import { Fragment } from "react";

import { credentialStatus, geminiVoiceKeyStatus } from "@wonderhome/core/ai/credentials";
import { describeKeySource, platformKey, resolveModelKey } from "@wonderhome/core/ai/model-key";
import { runtimeEnvForAi } from "@wonderhome/core/platform/settings/runtime-env";
import { platformGeminiVoiceKey, platformVoiceDefaults, resolveGeminiVoiceKey, resolveGoogleVoiceSharing, voiceKeyHolder } from "@wonderhome/core/voice/defaults";
import { loadDataUse } from "@wonderhome/core/ai/privacy-repository";
import { loadConfirmRequested } from "@wonderhome/core/conversation/consent-repository";
import { loadAiWords } from "@wonderhome/core/conversation/reply-words-repository";
import { AUTO_ADD_PERCENTS } from "@wonderhome/core/homebrain/intake/auto-add";
import { loadHealthFilers, loadRecordFirst } from "@wonderhome/core/household/direct-add-repository";
import { APPROVAL_SCOPES, MONEY_HEALTH_MODES, OUTSIDE_SENDER_MODES } from "@wonderhome/core/homebrain/intake/record-first";
import { loadHomeSendTidy } from "@wonderhome/core/household/homesend-tidy-repository";
import { loadNothingWaits } from "@wonderhome/core/household/nothing-waits-repository";
import { BAR_KINDS, effectiveBar, MIN_HISTORY } from "@wonderhome/core/homebrain/kind-bar";
import { listKindBars, loadChosenAutoAddPercent } from "@wonderhome/core/homebrain/kind-bar-repository";
import { MEMBER_RULE_KINDS, ruleKeyLabel, type RuleKind } from "@wonderhome/core/homebrain/rules";
import { listHouseholdRules } from "@wonderhome/core/homebrain/rules-repository";
import { recentDecisions } from "@wonderhome/core/homebrain/learning/decision-memory";
import { ruleEvidence, valueCapabilities } from "@wonderhome/core/homebrain/learning/decision-rules";
import { listMembers } from "@wonderhome/core/identity/households";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Card } from "@wonderhome/core/ui/card";
import { CollapsibleSection } from "@wonderhome/core/ui/collapsible-section";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { Badge } from "@wonderhome/core/ui/pill";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { SectionHeader } from "@wonderhome/core/ui/section-header";

import { removeAiKey, removeGeminiVoiceKey, saveAiKey, saveGeminiVoiceKey } from "../../(auth)/ai-key-actions";
import { saveDataUseAction } from "../../(auth)/privacy-actions";
import { AiKeyForm } from "../../_components/ai-key-form";
import { ReturnLink, returnLabelKey } from "../../_components/return-link";
import { safeReturnTo } from "../../_lib/return-to";
import { openKeyAlerts } from "@wonderhome/core/ai/key-alert-status";
import { AutoAddPercentPicker } from "../../_components/auto-add-percent-picker";
import { HealthFilersPicker } from "../../_components/health-filers-picker";
import { RecordFirstPicker } from "../../_components/record-first-picker";
import { HomeSendLearned } from "../../_components/homesend-learned";
import { HomeSendTidySwitch } from "../../_components/homesend-tidy-switch";
import { KeyAlertBanner } from "../../_components/key-alert-banner";
import { ConfirmRequestedSwitch } from "../../_components/confirm-requested-switch";
import { DataUseForm } from "../../_components/data-use-form";
import { formatDate, requireSession } from "../../_lib/session";
import { platformModelDown } from "../../_lib/platform-ai-key";
import { aiKeyFormLabels, dataUseFormLabels, dataUseLines, keySourceWords } from "../../_lib/settings-labels";
import { OpenOnHash } from "../../_components/open-on-hash";

export const metadata = { title: "AI Assistant" };
export const dynamic = "force-dynamic";

/**
 * The assistant's one settings page (Settings consolidation): which key
 * answers for the household, the household's own key, and what the
 * assistant may share with a model provider. Every member can read it;
 * only someone with `household.manage` sees the editors, and the actions
 * check that again on the server. A stored key is never shown back.
 */
/** Each "Nothing waits" switch's words. */
const NOTHING_WAITS_KEYS = { remind_checking: "remindChecking", apply_defaults: "applyDefaults", ask_checking: "askChecking" } as const;
/** Each "Nothing waits" card's tile, as the switch drew it before the cards folded. */
const NOTHING_WAITS_ICONS = { remind_checking: BellRing, apply_defaults: Clock, ask_checking: MessageCircleQuestion } as const;

export default async function AiAssistantSettingsPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  const [query, session] = await Promise.all([searchParams, requireSession("/settings/ai")]);
  const returnTo = safeReturnTo(query.returnTo);
  const { supabase, membership, view, viewer, secondary } = session;
  const householdId = membership.household.id;
  const [credential, voiceCredential, dataUse, confirmRequested, chosenPercent, recordFirst, keyAlerts, homesendTidy, nothingWaits, learned, members, kindBars, healthFilers, aiEnv, decisionMemories, aiWords] = await Promise.all([
    credentialStatus(supabase, householdId).catch(() => ({ configured: false, provider: null, updatedAt: null })),
    geminiVoiceKeyStatus(supabase, householdId).catch(() => ({ configured: false, provider: null, updatedAt: null })),
    loadDataUse(supabase, householdId),
    loadConfirmRequested(supabase, householdId),
    loadChosenAutoAddPercent(supabase, householdId),
    loadRecordFirst(supabase, householdId),
    openKeyAlerts(supabase, householdId),
    loadHomeSendTidy(supabase, householdId),
    loadNothingWaits(supabase, householdId),
    listHouseholdRules(supabase, householdId).catch(() => []),
    listMembers(supabase, householdId, null).catch(() => []),
    listKindBars(supabase, householdId).catch(() => []),
    loadHealthFilers(supabase, householdId),
    // The saved settings, waited for (bounded) on a server that hasn't read them yet, so "which key answers" is never a guess.
    runtimeEnvForAi(),
    // HomeSend's recent decisions, for each learned rule's "Why?" (14-084): from the household's own rows, never a model.
    recentDecisions(supabase, householdId).catch(() => []),
    loadAiWords(supabase, householdId).catch(() => false),
  ]);

  // Which key actually answers, decided in one place so the screen can never
  // disagree with the server about it.
  const key = resolveModelKey(credential.configured && credential.provider ? { provider: credential.provider, key: "set" } : null, platformKey(aiEnv));
  const manages = view.permissions.includes("household.manage");
  // WonderHome's key refused right now: an Admin sees one calm line; members see nothing of it (2026-11-21).
  const modelUnavailable = manages && key.source === "platform" ? await platformModelDown() : false;
  const keyNote = describeKeySource(key.source, { modelUnavailable });
  const { t } = session.locale;
  const keyWords = keySourceWords(t, key.source);
  // What HomeSend learned (14-066, and HomeBrain's household rules): "class2@lakeside.edu → Tara", what kind of rule, who taught it when.
  const nameOf = new Map(members.map((member) => [member.id, member.displayName]));
  const ruleType: Record<RuleKind, "person" | "area" | "category" | "item" | "place" | "pattern"> = {
    sender_child: "person",
    sender_person: "person",
    sender_area: "area",
    vendor_category: "category",
    phrase_item: "item",
    place_alias: "place",
    decision_pattern: "pattern",
  };
  // A rule promoted from three confirmations (14-084): "From secretary@society.in → Household note + Calendar", and "Why?" from the memory rows.
  const patternRow = (row: (typeof learned)[number], date: string) => {
    const value = valueCapabilities(row.valueText)
      .map((id) => t(`settingsPage.ai.learned.pattern.op.${id}`))
      .join(" + ");
    const key = row.key.startsWith("pattern:sender:") ? t("settingsPage.ai.learned.pattern.from", { sender: ruleKeyLabel(row.key) }) : `“${ruleKeyLabel(row.key)}”`;
    const evidence = ruleEvidence(decisionMemories, row);
    const day = (iso: string) => formatDate(membership.household.timezone, new Date(iso));
    const why = row.mixed
      ? evidence.broken
        ? t("settingsPage.ai.learned.pattern.whyDemoted", { title: evidence.broken.title, date: day(evidence.broken.createdAt) })
        : t("settingsPage.ai.learned.pattern.demoted")
      : evidence.confirmed.length > 0
        ? t("settingsPage.ai.learned.pattern.why", { count: row.times, items: evidence.confirmed.map((memory) => `“${memory.title}” (${day(memory.createdAt)})`).join(", ") })
        : undefined;
    const taught = row.mixed ? t("settingsPage.ai.learned.pattern.demoted") : t("settingsPage.ai.learned.pattern.confirmed", { count: row.times, date });
    return { id: row.id, name: `${key} → ${value}`, reason: `${t("settingsPage.ai.learned.type.pattern")} · ${taught}`, ...(why ? { why } : {}) };
  };
  const learnedRows = learned
    // A rule naming someone the household no longer has is not shown (and not used).
    .filter((row) => !MEMBER_RULE_KINDS.has(row.kind) || (row.valueMemberId !== null && nameOf.has(row.valueMemberId)))
    .map((row) => {
      const date = formatDate(membership.household.timezone, new Date(row.learnedAt));
      const by = row.learnedByMemberId ? nameOf.get(row.learnedByMemberId) : undefined;
      if (row.kind === "decision_pattern") return patternRow(row, date);
      const value = MEMBER_RULE_KINDS.has(row.kind)
        ? nameOf.get(row.valueMemberId!)!
        : row.kind === "sender_area" && (BAR_KINDS as readonly string[]).includes(row.valueText ?? "")
          ? t(`settingsPage.ai.kindBars.kind.${row.valueText as (typeof BAR_KINDS)[number]}`)
          : (row.valueText ?? "");
      const key = row.kind === "phrase_item" || row.kind === "place_alias" ? `“${ruleKeyLabel(row.key)}”` : ruleKeyLabel(row.key);
      const taught = row.mixed
        ? row.kind === "sender_child"
          ? t("settingsPage.ai.learned.mixed")
          : t("settingsPage.ai.learned.mixedAny")
        : by
          ? t(row.source === "correction" ? "settingsPage.ai.learned.corrected" : "settingsPage.ai.learned.by", { name: by, date })
          : t("settingsPage.ai.learned.on", { date });
      const times = !row.mixed && row.times > 1 ? ` · ${t("settingsPage.ai.learned.times", { count: row.times })}` : "";
      return { id: row.id, name: `${key} → ${value}`, reason: `${t(`settingsPage.ai.learned.type.${ruleType[row.kind]}`)} · ${taught}${times}` };
    });
  // Each kind's bar (HomeBrain): the Admin's when chosen, else from the household's own undo and correction rate.
  const autoAddPercent = chosenPercent ?? 0;
  const barRows = BAR_KINDS.map((kind) => {
    const bar = effectiveBar({ kind, adminPercent: null, learned: kindBars });
    const history = bar.history;
    return {
      kind,
      name: t("settingsPage.ai.kindBars.row", { kind: t(`settingsPage.ai.kindBars.kind.${kind}`), percent: bar.percent }),
      reason: history && history.added >= MIN_HISTORY ? t("settingsPage.ai.kindBars.reason", { added: history.added, errors: history.undone + history.corrected }) : t("settingsPage.ai.kindBars.reasonNew"),
    };
  });
  // Gemini voice runs only on Google, in one order (voice/defaults.ts): the household's voice key, else its
  // assistant key when Google's; then WonderHome's voice key, else WonderHome's assistant key when Google's.
  // Resolved from "is one set", never from a key value: nothing here reaches the page but words.
  const voiceKey = resolveGeminiVoiceKey({
    householdVoice: voiceCredential.configured ? { provider: "google", key: "set" } : null,
    householdAssistant: credential.configured && credential.provider ? { provider: credential.provider, key: "set" } : null,
    platformVoice: platformGeminiVoiceKey(aiEnv) ? { provider: "google", key: "set" } : null,
    platformAssistant: platformKey(aiEnv) ? { provider: platformKey(aiEnv)!.provider, key: "set" } : null,
  });
  const voiceHolder = voiceKeyHolder(voiceKey);
  const voiceLine = voiceCredential.configured
    ? t("settingsPage.ai.voiceKey.own", { date: voiceCredential.updatedAt ? formatDate(membership.household.timezone, voiceCredential.updatedAt, "long") : "" })
    : voiceHolder === "own"
      ? t("settingsPage.ai.voiceKey.assistant")
      : voiceHolder === "platform"
        ? t("settingsPage.ai.voiceKey.platform")
        : t("settingsPage.ai.voiceKey.none");
  // Voice to Google: the household's own answer, else WonderHome's default; said in plain words where it applies.
  const voiceDefaults = platformVoiceDefaults(aiEnv);
  const googleVoice = resolveGoogleVoiceSharing({ household: dataUse.googleVoice, platform: voiceDefaults.shareWithGoogle });
  const googleVoiceLine = !dataUse.allowProviderContent || !googleVoice.value
    ? t("settingsPage.ai.share.googleVoice.off")
    : googleVoice.origin === "household"
      ? t("settingsPage.ai.share.googleVoice.on")
      : t("settingsPage.ai.share.googleVoice.default");
  // Each folded card's one line: what is set, in words (the owner, 2026-11-21).
  const recordFirstSummary = (setting: "approvalScope" | "moneyHealth" | "outsideSenders", value: string) =>
    value === "actions" ? t("settingsPage.ai.summary.actions") : value === "confirmed" ? t("settingsPage.ai.summary.confirmed") : value === "ask_once" ? t("settingsPage.ai.summary.askOnce") : t(`settingsPage.ai.recordFirst.${setting}.${value}` as TranslationKey);
  const filerChoices = members.filter((member) => member.status === "active" && (member.memberType === "adult" || member.memberType === "helper")).map((member) => ({ id: member.id, name: member.displayName, helper: member.memberType === "helper" }));
  const healthFilerNames = filerChoices.filter((member) => healthFilers.includes(member.id)).map((member) => member.name);
  const shareLines = [...dataUseLines(t, dataUse), googleVoiceLine];
  // The environment variable's name keeps its own code styling wherever the sentence puts it.

  return (
    <AppShell active="more" viewer={viewer} secondary={secondary} pathname="/settings/ai" back={{ href: "/settings", label: t("settingsPage.backToSettings") }} title={t("settingsPage.ai.title")}>
      <div className="space-y-6">
        <OpenOnHash />
        <header className="wh-rise">
          <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">{t("settingsPage.ai.title")}</h1>
          <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.lede", { household: membership.household.name })}</p>
        </header>
        {returnTo ? <ReturnLink href={returnTo} label={t(returnLabelKey(returnTo))} /> : null}
        {/* This is the page the banner sends an Admin to, so it says what is wrong without a link back to itself. */}
        <KeyAlertBanner alerts={keyAlerts} manages={manages} link={false} t={t} />

        {/* What HomeTalk does with a request (HomeBrain 4.0 §3.9): first, because it is what a person meets every day.
            Each setting is a folding card (the owner, 2026-11-21: "make these collapsible cards with chevron"):
            folded, its tile, title and what is set in words; open, the full description and its one control. */}
        <section id="acting" className="space-y-3">
          <SectionHeader title={t("settingsPage.ai.section.acting")} />
          <CollapsibleSection as="h3" icon={MessageCircleQuestion} tone="primary" title={t("settingsPage.ai.confirmRequested.title")} intro={t(confirmRequested ? "settingsPage.ai.summary.confirmOn" : "settingsPage.ai.summary.confirmOff")}>
            <ConfirmRequestedSwitch
              householdId={householdId}
              confirm={confirmRequested}
              manages={manages}
              folded
              labels={{
                title: t("settingsPage.ai.confirmRequested.title"),
                on: t("settingsPage.ai.confirmRequested.on"),
                off: t("settingsPage.ai.confirmRequested.off"),
                adminDecides: t("settingsPage.adminDecides"),
              }}
            />
          </CollapsibleSection>
          {/* "Every reply in the AI's words" (plan "AI for every decision", phase 4): how HomeTalk says what it found. */}
          <CollapsibleSection id="ai-words" as="h3" icon={Sparkles} tone="ai" title={t("settingsPage.ai.aiWords.title")} intro={t(aiWords ? "settingsPage.ai.summary.on" : "settingsPage.ai.summary.off")}>
            <HomeSendTidySwitch
              householdId={householdId}
              on={aiWords}
              manages={manages}
              which="ai_words"
              folded
              labels={{
                title: t("settingsPage.ai.aiWords.title"),
                on: t("settingsPage.ai.aiWords.on"),
                off: t("settingsPage.ai.aiWords.off"),
                detail: t("settingsPage.ai.aiWords.detail"),
                adminDecides: t("settingsPage.adminDecides"),
              }}
            />
          </CollapsibleSection>
          {/* HomeSend's bar for adding on its own (the owner, 2026-10-26): beside the other "acting" choice. */}
          <CollapsibleSection
            as="h3"
            icon={Gauge}
            tone="primary"
            title={t("settingsPage.ai.autoAdd.title")}
            intro={chosenPercent !== null ? t("settingsPage.ai.autoAdd.option", { percent: chosenPercent }) : t("settingsPage.ai.summary.autoAddEach")}
          >
            <AutoAddPercentPicker
              householdId={householdId}
              percent={autoAddPercent}
              options={[0, ...AUTO_ADD_PERCENTS]}
              manages={manages}
              folded
              labels={{
                title: t("settingsPage.ai.autoAdd.title"),
                detail: t("settingsPage.ai.autoAdd.detail"),
                option: { 0: t("settingsPage.ai.autoAdd.optionAuto"), ...Object.fromEntries(AUTO_ADD_PERCENTS.map((percent) => [percent, t("settingsPage.ai.autoAdd.option", { percent })])) },
                adminDecides: t("settingsPage.adminDecides"),
              }}
            />
            {/* Each kind's bar right now (HomeBrain knows): one line each, or the Admin's bar for all. */}
            <div id="kind-bars" className="border-t border-[var(--wh-border)] pt-3">
              <p className="text-sm font-semibold">{t("settingsPage.ai.kindBars.title")}</p>
              {chosenPercent !== null ? (
                <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.kindBars.admin", { percent: chosenPercent })}</p>
              ) : (
                <>
                  <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.kindBars.detail")}</p>
                  <ul className="mt-2 divide-y divide-[var(--wh-border)]">
                    {barRows.map((row) => (
                      <li key={row.kind} className="py-2">
                        <p className="text-sm font-medium break-words">{row.name}</p>
                        <p className="text-xs text-[var(--wh-foreground-subtle)]">{row.reason}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </CollapsibleSection>
          {/* Record first (the owner, 2026-11-14): what waits, money and health, new email senders — beside the bar. */}
          {(
            [
              ["approvalScope", "approval-scope", APPROVAL_SCOPES, recordFirst.approvalScope, Hourglass, "primary"],
              ["moneyHealth", "money-health", MONEY_HEALTH_MODES, recordFirst.moneyHealth, Wallet, "money"],
              ["outsideSenders", "new-senders", OUTSIDE_SENDER_MODES, recordFirst.outsideSenders, Mail, "primary"],
            ] as const
          ).map(([setting, anchor, options, value, icon, tone]) => (
            <Fragment key={setting}>
              <CollapsibleSection id={anchor} as="h3" icon={icon} tone={tone} title={t(`settingsPage.ai.recordFirst.${setting}.title`)} intro={recordFirstSummary(setting, value)}>
                <RecordFirstPicker
                  householdId={householdId}
                  setting={setting}
                  value={value}
                  options={options}
                  manages={manages}
                  folded
                  labels={{
                    title: t(`settingsPage.ai.recordFirst.${setting}.title`),
                    detail: t(`settingsPage.ai.recordFirst.${setting}.detail`),
                    option: Object.fromEntries(options.map((option: string) => [option, t(`settingsPage.ai.recordFirst.${setting}.${option}` as TranslationKey)])),
                    adminDecides: t("settingsPage.adminDecides"),
                  }}
                />
              </CollapsibleSection>
              {setting === "moneyHealth" ? (
                // Who may file health records for others (the owner, 2026-11-20): right after "Money and health entries", never a child.
                <CollapsibleSection id="health-filers" as="h3" icon={HeartPulse} tone="health" title={t("settingsPage.ai.healthFilers.title")} intro={healthFilerNames.length > 0 ? healthFilerNames.join(", ") : t("settingsPage.ai.summary.nobody")}>
                  <HealthFilersPicker
                    householdId={householdId}
                    members={filerChoices}
                    selected={healthFilers}
                    manages={manages}
                    folded
                    labels={{
                      title: t("settingsPage.ai.healthFilers.title"),
                      detail: t("settingsPage.ai.healthFilers.detail"),
                      nobody: t("settingsPage.ai.healthFilers.nobody"),
                      helper: t("settingsPage.ai.healthFilers.helper"),
                      adminDecides: t("settingsPage.adminDecides"),
                    }}
                  />
                </CollapsibleSection>
              ) : null}
            </Fragment>
          ))}
          {/* HomeSend's daily tidy (the owner, 2026-11-03): beside the other HomeSend choices. */}
          <CollapsibleSection id="homesend-tidy" as="h3" icon={Archive} tone="ai" title={t("settingsPage.ai.homesendTidy.title")} intro={t(homesendTidy !== false ? "settingsPage.ai.summary.on" : "settingsPage.ai.summary.off")}>
            <HomeSendTidySwitch
              householdId={householdId}
              on={homesendTidy !== false}
              manages={manages}
              folded
              labels={{
                title: t("settingsPage.ai.homesendTidy.title"),
                on: t("settingsPage.ai.homesendTidy.on"),
                off: t("settingsPage.ai.homesendTidy.off"),
                detail: t("settingsPage.ai.homesendTidy.detail"),
                adminDecides: t("settingsPage.adminDecides"),
              }}
            />
          </CollapsibleSection>
          {/* "Nothing waits" (2026-11-14): decisions 3 and 4, each an Admin can switch back; "Looks right?" (2026-11-20), off unless turned on. */}
          {(["remind_checking", "apply_defaults", "ask_checking"] as const).map((which) => {
            const key = NOTHING_WAITS_KEYS[which];
            const stored = which === "remind_checking" ? nothingWaits.remindChecking : which === "apply_defaults" ? nothingWaits.applyDefaults : nothingWaits.askChecking;
            const on = which === "ask_checking" ? stored === true : stored !== false;
            return (
              <CollapsibleSection key={which} id={`nothing-waits-${which}`} as="h3" icon={NOTHING_WAITS_ICONS[which]} tone="ai" title={t(`settingsPage.ai.${key}.title`)} intro={t(on ? "settingsPage.ai.summary.on" : "settingsPage.ai.summary.off")}>
                <HomeSendTidySwitch
                  householdId={householdId}
                  which={which}
                  on={on}
                  manages={manages}
                  folded
                  labels={{
                    title: t(`settingsPage.ai.${key}.title`),
                    on: t(`settingsPage.ai.${key}.on`),
                    off: t(`settingsPage.ai.${key}.off`),
                    detail: t(`settingsPage.ai.${key}.detail`),
                    adminDecides: t("settingsPage.adminDecides"),
                  }}
                />
              </CollapsibleSection>
            );
          })}
          {/* What HomeSend has learned (14-066): so the same question is never asked twice. */}
          <CollapsibleSection id="homesend-learned" as="h3" icon={Sparkles} tone="ai" title={t("settingsPage.ai.learned.title")} intro={learnedRows.length > 0 ? t("settingsPage.ai.summary.learned", { count: learnedRows.length }) : t("settingsPage.ai.summary.learnedNone")}>
            <HomeSendLearned
              householdId={householdId}
              rows={learnedRows}
              manages={manages}
              folded
              labels={{
                title: t("settingsPage.ai.learned.title"),
                intro: t("settingsPage.ai.learned.intro"),
                empty: t("settingsPage.ai.learned.empty"),
                forget: t("settingsPage.ai.learned.forget"),
                forgetAll: t("settingsPage.ai.learned.forgetAll"),
                forgotten: t("settingsPage.ai.learned.forgotten"),
                adminDecides: t("settingsPage.adminDecides"),
                why: t("settingsPage.ai.learned.why"),
              }}
            />
          </CollapsibleSection>
        </section>


        <section id="provider-key" className="scroll-mt-20">
          <SectionHeader title={t("settingsPage.ai.section.key")} />
          <Card className="space-y-4 p-4">
            <div className="flex items-start gap-3">
              <IconTile icon={Bot} tone="ai" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{keyWords.title}</p>
                <p className="mt-0.5 text-xs text-[var(--wh-foreground-muted)]">{keyWords.detail}</p>
                {modelUnavailable ? <p className="mt-1 text-xs text-[var(--wh-attention)]">{t("settingsPage.ai.source.platform.unavailable")}</p> : null}
                {key.source !== "household" || credential.updatedAt ? (
                  <p className="mt-1 text-xs font-medium">
                    {key.source === "household" && credential.updatedAt
                      ? t("settingsPage.ai.answeringNow.household", { date: formatDate(membership.household.timezone, credential.updatedAt, "long") })
                      : key.source === "platform"
                        ? t("settingsPage.ai.answeringNow.platform")
                        : t("settingsPage.ai.answeringNow.none")}
                  </p>
                ) : null}
              </div>
              <Badge tone={keyNote.tone === "attention" ? "attention" : "handled"}>
                {key.source === "household" ? t("settingsPage.badge.yourKey") : key.source === "platform" ? t("settingsPage.badge.included") : t("settingsPage.ai.badge.rulesOnly")}
              </Badge>
            </div>

            {manages ? (
              <>
                <p className="text-xs text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.ownKeyIntro")}</p>
                <AiKeyForm householdId={householdId} save={saveAiKey} remove={removeAiKey} configured={credential.configured} provider={credential.provider} labels={aiKeyFormLabels(t)} returnTo={returnTo} />
                {key.source === "none" ? (
                  <p className="rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2 text-xs text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.noPlatformKey")}</p>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-[var(--wh-foreground-subtle)]">{t("settingsPage.adminDecides")}</p>
            )}
          </Card>
        </section>

        <CollapsibleSection id="voice-key" icon={Mic} tone="ai" title={t("settingsPage.ai.voiceKey.title")} intro={voiceLine}>
          {voiceHolder !== "none" ? (
            <Badge tone="handled">{t(voiceKey.source === "household" ? "settingsPage.ai.voiceKey.holder.own" : "settingsPage.ai.voiceKey.holder.platform")}</Badge>
          ) : null}
          <p className="text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.voiceKey.intro")}</p>
          {voiceCredential.configured && (platformGeminiVoiceKey(aiEnv) || platformKey(aiEnv)?.provider === "google") ? (
            <p className="text-xs text-[var(--wh-foreground-muted)]">{t("settingsPage.ai.voiceKey.removeFallsBack")}</p>
          ) : null}
          {manages ? (
            <AiKeyForm
              householdId={householdId}
              save={saveGeminiVoiceKey}
              remove={removeGeminiVoiceKey}
              configured={voiceCredential.configured}
              labels={{ ...aiKeyFormLabels(t), useOwn: t("settingsPage.ai.voiceKey.save"), remove: t("settingsPage.ai.voiceKey.remove") }}
              returnTo={returnTo}
              googleOnly
            />
          ) : (
            <p className="text-xs text-[var(--wh-foreground-subtle)]">{t("settingsPage.adminDecides")}</p>
          )}
        </CollapsibleSection>

        {/* Read on the server every time. A screen cannot cache its way into a more permissive answer (story 15-005). */}
        <CollapsibleSection id="share" icon={ShieldCheck} tone="primary" title={t("settingsPage.ai.section.share")} intro={shareLines[0]}>
          <ul className="space-y-1.5">
            {shareLines.map((line) => (
              <li key={line} className="text-sm text-[var(--wh-foreground-muted)]">{line}</li>
            ))}
          </ul>
          {manages ? (
            <DataUseForm action={saveDataUseAction} householdId={householdId} policy={dataUse} labels={dataUseFormLabels(t)} googleVoiceDefault={voiceDefaults.shareWithGoogle} returnTo={returnTo} />
          ) : (
            <p className="text-xs text-[var(--wh-foreground-subtle)]">{t("settingsPage.adminDecides")}</p>
          )}
        </CollapsibleSection>

        <QuoteCard>{t("settingsPage.ai.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}

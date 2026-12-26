import {
  CalendarDays,
  CircleCheck,
  Mail,
  Receipt,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";

import { may } from "@wonderhome/core/billing/repository";
import type { Translate } from "@wonderhome/core/i18n/translate";
import { billedMonths, type BilledMonth } from "@wonderhome/core/finance/billed-months";
import { listBudgets } from "@wonderhome/core/finance/budget-repository";
import { budgetSpend, type BudgetPayment } from "@wonderhome/core/finance/budgets";
import { describeEmailHealth } from "@wonderhome/core/finance/email-connector";
import { isoDateIn } from "@wonderhome/core/context/format";
import {
  budgetView,
  format as formatMoney,
  type Obligation,
} from "@wonderhome/core/finance/payments";
import { BILL_TYPES } from "@wonderhome/core/finance/bill-catalog";
import { BillRow, BillRowsProvider, TransactionRow, type BillRowsShared, type PaidControls } from "./bill-rows";
import { billDetail, billRowView, billRowWords, transactionRowView, type BillRowView, type HistoryRow } from "./bill-row-view";
import { SpendLines, type SpendSeries } from "./spend-lines";
import type { TranslationKey } from "@wonderhome/core/i18n/translate";
import { homePlaceFrom, payeesFor } from "@wonderhome/core/finance/payees";
import { billPeriods, PERIODS_BEHIND } from "@wonderhome/core/finance/periods";
import {
  financeAgenda,
  listGivenPeriods,
  listObligations,
} from "@wonderhome/core/finance/repository";
import { loadHouseholdAddress } from "@wonderhome/core/household/address";
import {
  isHouseholdAdmin,
  listMembers,
} from "@wonderhome/core/identity/households";
import { listIntegrations } from "@wonderhome/core/integrations/repository";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Card } from "@wonderhome/core/ui/card";
import {
  ExpandableMetricRow,
  MetricDetailEmpty,
  type ExpandableMetric,
} from "@wonderhome/core/ui/expandable-metric-card";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { PillLink } from "@wonderhome/core/ui/pill";
import { sourcedBillIds, unconfirmedEntityIds } from "@wonderhome/core/homesend/changes";
import { billCategory, planTidy, type KeepReason } from "@wonderhome/core/finance/duplicates";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { SectionHeader } from "@wonderhome/core/ui/section-header";
import { SegmentedControl } from "@wonderhome/core/ui/segmented-control";
import { EmptyState } from "@wonderhome/core/ui/states";

import { markPaidProps } from "../_lib/mark-paid";
import { billsTotal, daysOverdue, groupBills } from "@wonderhome/core/finance/bill-groups";
import { isPartRow, remainingMinor } from "@wonderhome/core/finance/part-payment";
import { listSkips } from "@wonderhome/core/finance/recurring";
import { isFiltering, matchesBill, matchesPayment, parseBillFilter, payeeChoices } from "@wonderhome/core/finance/bill-filter";
import { Select } from "@wonderhome/core/ui/select";
import { Button } from "@wonderhome/core/ui/button";
import { AutopayRunNote } from "../_components/bill-autopay-control";
import { listAutopay, listAutopayRuns, type AutopayRun } from "@wonderhome/core/finance/autopay";
import { listShares, yearByKind, type Share } from "@wonderhome/core/finance/bill-split";
import { AgendaExpandableRow } from "../_components/agenda-expandable-row";
import {
  AddBillButton,
  AddBudgetButton,
  AddTransactionButton,
  BudgetRowControls,
  type BillChoices,
  type BillPeriodLabels,
  type TransactionBill,
} from "../_components/finance-forms";
import { billFormLabels, billKindName } from "../_lib/bill-form-labels";
import { BillTidyButton, type TidyGroup, type TidyRow } from "../_components/bill-tidy";
import { formatDate, requireSession } from "../_lib/session";
import { dateTimeFormat, listFormat } from "@wonderhome/core/lib/intl";

export const metadata = { title: "Bills & Finance" };
export const dynamic = "force-dynamic";

/**
 * Bills & Finance (requirements §20): Overview and Transactions, plus a light
 * monthly trend. Not a personal-finance app: what is due, who it is on, and
 * whether it is unusual. Paying needs approval and step-up, and no payment
 * provider is live, so "Pay" prepares an intent and stops there.
 */
export default async function BillsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; kind?: string; payee?: string; who?: string; autopay?: string }>;
}) {
  const [{ tab, autopay: autopayFocus, ...filterParams }, session] = await Promise.all([
    searchParams,
    requireSession("/bills"),
  ]);
  const { supabase, membership, view, viewer, secondary, locale } = session;
  const { t } = locale;
  const householdId = membership.household.id;
  const timezone = membership.household.timezone;
  const shell = {
    active: "more" as const,
    viewer,
    secondary,
    pathname: "/bills",
    back: { href: "/more", label: t("common.back") },
    title: t("nav.item.bills"),
  };

  if (!view.permissions.includes("finance.view")) {
    return (
      <AppShell {...shell}>
        <EmptyState
          icon={ShieldCheck}
          title={t("bills.notAvailable.title")}
          description={t("bills.notAvailable.lede")}
        />
      </AppShell>
    );
  }

  const entitlement = await may(supabase, householdId, "finance.bills");
  if (!entitlement.allowed) {
    return (
      <AppShell {...shell}>
        <EmptyState
          icon={Wallet}
          tone="money"
          title={t("bills.notInPlan")}
          description={entitlement.reason}
        />
      </AppShell>
    );
  }

  const today = isoDateIn(new Date(), timezone);
  const active = tab === "transactions" || tab === "budget" ? tab : "overview";
  const yearStart = `${today.slice(0, 4)}-01`;
  const yearPayments = () =>
    supabase
      .from("obligation_history")
      .select("obligation_id, period_label, amount_minor, currency, kind, paid_on")
      .eq("household_id", householdId)
      .order("period_label", { ascending: false })
      .limit(2000);
  const [agenda, obligations, members, historyRows, budgetRows, integrations, address, givenPeriods, checkingIds, sourcedIds, skips, shares, yearRows, lateRows, autopayIds, autopayRuns] =
    await Promise.all([
      financeAgenda(supabase, householdId).catch(() => null),
      listObligations(supabase, householdId).catch(() => []),
      listMembers(
        supabase,
        householdId,
        membership.household.ownerMemberId,
      ).catch(() => []),
      supabase
        .from("obligation_history")
        // `*`: the part-payment columns (11-019) come through once they exist, and nothing breaks before.
        .select("*")
        .eq("household_id", householdId)
        .order("period_label", { ascending: false })
        .limit(120),
      listBudgets(supabase, householdId).catch(() => []),
      listIntegrations(supabase, householdId).catch(() => []),
      // Where the family lives, for the payees each kind of bill offers (11-010).
      loadHouseholdAddress(supabase, householdId).catch(() => null),
      // Amounts given ahead for coming months; paid months are the history above.
      listGivenPeriods(supabase, householdId).catch(() => new Map()),
      // Bills HomeSend added and is still checking (14-062): "Checking" on the row itself.
      unconfirmedEntityIds(supabase, householdId).catch(() => new Set<string>()),
      // Bills that came from something sent in: "Tidy up" suggests keeping these (2026-11-20).
      sourcedBillIds(supabase, householdId).catch(() => new Set<string>()),
      // Months an Admin skipped on a recurring bill (11-022).
      listSkips(supabase, householdId).catch(() => new Map<string, Set<string>>()),
      // How bills are split between adults (11-026).
      listShares(supabase, householdId).catch(() => new Map<string, Share[]>()),
      // This year's payments, by the month they are for or the day they were made: spend by kind (11-026)
      // and what each budget has used. The list above holds only the latest, and a yearly budget lost the rest (HOME-60).
      // Two reads that never overlap, so no filter is built out of text.
      yearPayments().gte("period_label", yearStart),
      yearPayments().lt("period_label", yearStart).gte("paid_on", `${yearStart}-01`),
      // Bills on autopay and the payments it recorded that are still Checking (11-024); none before its migration.
      listAutopay(supabase, householdId).catch(() => new Set<string>()),
      listAutopayRuns(supabase, householdId).catch((): AutopayRun[] => []),
    ]);

  // A stale mailbox and "no bills by email" must never look alike (17-003): if
  // a connected mailbox is not working, the screen says so before the totals.
  // The tone is the domain's decision; the words are the reader's (story 22-004).
  const mailHealth =
    integrations
      .filter((integration) => integration.kind === "email")
      .map((integration) => {
        const health = describeEmailHealth({
          status: integration.status,
          lastSuccessAt: integration.lastSuccessAt,
        });
        return { ...health, message: mailHealthWords(t, integration.status, integration.lastSuccessAt) ?? health.message };
      })
      .find((health) => health.tone !== "silent") ?? null;

  const history = (historyRows.data as HistoryRow[] | null) ?? [];
  // What each budget has used this period, from the payments on record, in
  // the budget's own currency only (story 22-007). A payment's kind is its
  // own when recorded, else its bill's.
  const kindOfBill = new Map(obligations.map((o) => [o.id, o.kind as string]));
  // And the line item it is (electricity, petrol…), what a budget is now set for (2026-10-20).
  const typeOfBill = new Map(obligations.map((o) => [o.id, o.billType ?? null]));
  const thisYearRows = [...(yearRows.data ?? []), ...(lateRows.data ?? [])] as Pick<HistoryRow, "obligation_id" | "period_label" | "amount_minor" | "currency" | "kind" | "paid_on">[];
  const payments: BudgetPayment[] = thisYearRows.flatMap((row) => {
    const kind = row.kind ?? kindOfBill.get(row.obligation_id);
    return kind ? [{ kind, billType: typeOfBill.get(row.obligation_id) ?? null, currency: row.currency, amountMinor: Number(row.amount_minor), paidOn: row.paid_on, periodLabel: row.period_label }] : [];
  });
  const budgets = budgetRows.map((budget) => ({ ...budget, ...budgetSpend(budget, payments, today) }));
  const nameOf = (id: string | null) =>
    members.find((member) => member.id === id)?.displayName ?? null;
  const admin = isHouseholdAdmin(membership);
  const memberNames = new Map(members.map((member) => [member.id, member.displayName]));
  // A year's spend by kind beside the months (11-026): a payment's own kind, else its bill's; per currency, never converted.
  const thisYear = Number(today.slice(0, 4));
  const kindOfBillId = new Map(obligations.map((o) => [o.id, o.kind as string]));
  const byKind = yearByKind(
    thisYearRows.map((row) => ({ kind: row.kind ?? kindOfBillId.get(row.obligation_id) ?? null, amountMinor: Number(row.amount_minor), currency: row.currency, periodLabel: row.period_label })),
    thisYear,
  );
  const formLabels = billFormLabels(t);
  // "2 payments in USD, 1 payment in EUR" — counted, never converted (story 22-007).
  const paymentsIn = (counts: { currency: string; count: number }[]) =>
    counts.map(({ currency: other, count }) => t("bills.paymentsIn", { count, currency: other })).join(", ");
  // Totals are shown in the currency the household's bills are actually in;
  // the household's own currency only when nothing is on record yet. No
  // amount is ever converted (story 22-007).
  const householdCurrency = session.locale.preferences.currency;
  const currency =
    obligations.find((o) => o.currency)?.currency ??
    history[0]?.currency ??
    householdCurrency;

  // Search and filter by kind, payee or person (11-025): the lists only; budgets keep every payment.
  const filter = parseBillFilter(filterParams);
  const upcoming = obligations
    .filter((o) => o.status !== "paid" && o.status !== "cancelled" && matchesBill(o, filter))
    .sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999"));
  const settled = obligations.filter((o) => o.status === "paid" && matchesBill(o, filter));
  const shownHistory = isFiltering(filter) ? history.filter((row) => matchesPayment(row, obligations.find((o) => o.id === row.obligation_id), filter)) : history;
  // Grouped by what the reader is deciding, with one total line (the owner, 2026-11-21).
  // What is left on a bill paid in part counts, not the whole again (11-019).
  const partRowOf = (bill: { id: string; dueOn: string | null }) =>
    bill.dueOn ? (history.find((h) => h.obligation_id === bill.id && h.period_label === bill.dueOn!.slice(0, 7) && isPartRow(h)) ?? null) : null;
  const total = billsTotal(
    upcoming.map((bill) => ({ ...bill, amountMinor: remainingMinor(bill.amountMinor, partRowOf(bill)) })),
    today,
  );
  const sums = (rows: { minor: number; currency: string }[]) => listFormat(viewer.language, { type: "conjunction" }).format(rows.map((row) => formatMoney(row.minor, row.currency)));
  const totalLine = [
    total.due.length > 0 ? t("bills.total.due", { amount: sums(total.due) }) : null,
    total.overdue.length > 0 ? t("bills.total.overdue", { amount: sums(total.overdue) }) : null,
    total.amountsMissing > 0 ? t("bills.total.missing", { count: total.amountsMissing }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // "Tidy up" (the owner, 2026-11-20): bills that look entered twice, from the
  // records alone, and the whole list to pick from. Suggestions only.
  const tidy = admin && upcoming.length > 1 ? tidyFor(upcoming) : null;
  function tidyFor(bills: Obligation[]) {
    const plan = planTidy(bills.map((bill) => ({ ...bill, checking: checkingIds.has(bill.id), fromSource: sourcedIds.has(bill.id) })));
    const byId = new Map(bills.map((bill) => [bill.id, bill]));
    const kindName = (bill: Obligation) => {
      const category = billCategory(bill);
      return category.typical ? t(`bills.type.${category.key}` as TranslationKey) : bill.name;
    };
    const longDate = (iso: string) => formatDate(timezone, new Date(iso), "long");
    const list = (items: string[]) => listFormat(viewer.language, { type: "conjunction" }).format(items);
    const rows: TidyRow[] = bills.map((bill) => ({
      id: bill.id,
      name: bill.name,
      detail: billDetail(t, timezone, bill),
      checking: checkingIds.has(bill.id) ? t("homesend.history.checking") : null,
    }));
    const groups: TidyGroup[] = plan.duplicates.map((group) => {
      const members = group.ids.map((id) => byId.get(id)!);
      const amounts = list(members.map((bill) => (bill.amountMinor !== null && bill.currency ? formatMoney(bill.amountMinor, bill.currency) : t("bills.amountNotIn"))));
      const what = kindName(members[0]!);
      const reason = group.sameDay
        ? t("bills.tidy.reasonSameDay", { what, amounts, date: longDate(members[0]!.dueOn!) })
        : t("bills.tidy.reasonNear", { what, amounts, dates: list([...new Set(members.map((bill) => longDate(bill.dueOn!)))]) });
      return { reason, ids: group.ids, keepId: group.keepId, keepNote: t(`bills.tidy.suggested.${group.keepBecause satisfies KeepReason}` as TranslationKey) };
    });
    // The pick list, a kind's bills together in due order, in the order the list shows them.
    const seriesOf = new Map(plan.series.flatMap((series) => series.ids.map((id) => [id, series] as const)));
    const emitted = new Set<string>();
    const sections: { label: string | null; ids: string[] }[] = [];
    for (const bill of bills) {
      const series = seriesOf.get(bill.id);
      if (!series) sections.push({ label: null, ids: [bill.id] });
      else if (!emitted.has(series.category.key)) {
        emitted.add(series.category.key);
        sections.push({ label: kindName(bill), ids: series.ids });
      }
    }
    return { rows, groups, sections };
  }
  const needs = agenda ? [...agenda.bills, ...agenda.anomalies] : [];
  const trackedBills = obligations
    .filter((o) => o.status !== "cancelled")
    .map((o) => ({
      id: o.id,
      name: o.name,
      currency: o.currency,
      kind: o.kind,
      payee: o.payee,
      responsibleMemberId: o.responsibleMemberId,
    }));
  // What the transaction form offers: who can own a payment, and the payees
  // and written-in kinds this household has already used.
  const transactionChoices = {
    members: members
      .filter((member) => member.status === "active" && member.memberType !== "child")
      .map((member) => ({ id: member.id, displayName: member.displayName })),
    payeeOptions: distinct([
      ...obligations.map((o) => o.payee),
      ...history.map((row) => row.payee),
    ]),
    kindOptions: distinct(history.map((row) => row.kind)),
  };
  // "Mark paid" on every unpaid bill and "Mark as unpaid" on a settled one
  // (the owner, 2026-11-21), for whoever may change a bill. It records a
  // payment made elsewhere; WonderHome never pays.
  const paidControls: PaidControls | null = admin
    ? {
        markPaid: markPaidProps(t, { householdId, timezone, currency: householdCurrency }),
        payers: transactionChoices.members.map((member) => ({ id: member.id, name: member.displayName })),
        unpaid: { button: t("bills.markUnpaid.button"), done: t("bills.markUnpaid.done"), failed: t("bills.markPaid.failed") },
      }
    : null;
  // The bill form's choices: each typical bill, and its payees nearest the
  // home first (11-010). Worked out here; the browser gets only the names.
  const home = homePlaceFrom(address?.formattedAddress ?? null, membership.locale?.household.region ?? null);
  const billChoices: BillChoices = {
    types: BILL_TYPES.map((type) => ({ key: type.key, kind: type.kind, recurrence: type.recurrence, payees: type.payees })),
    payees: Object.fromEntries([...new Set(BILL_TYPES.map((type) => type.payees))].map((category) => [category, payeesFor(category, home)])),
    householdPayees: transactionChoices.payeeOptions,
    members: transactionChoices.members,
    place: home.city ?? home.state,
  };
  const monthName = dateTimeFormat(viewer.language, { month: "long", year: "numeric", timeZone: "UTC" });
  const periodLabels: BillPeriodLabels = {
    fill: t("bills.periods.fill", { month: "{month}" }),
    fillTitle: t("bills.periods.fillTitle", { name: "{name}", month: "{month}" }),
    fillDescription: t("bills.periods.fillDescription"),
    amount: formLabels.amount,
    paidOn: t("bills.periods.paidOn"),
    save: t("bills.periods.save"),
    saving: formLabels.saving,
    clear: t("bills.periods.clear"),
  };
  // Sent once for every row on the page (`bill-rows.tsx`).
  const shared: BillRowsShared = {
    householdId,
    admin,
    today,
    words: billRowWords(t),
    quick: {
      edit: t("bills.quick.edit"),
      save: t("bills.quick.save"),
      cancel: t("bills.quick.cancel"),
      saved: t("bills.quick.saved"),
      failed: t("bills.markPaid.failed"),
      someone: t("bills.quick.nobody"),
      snooze: t("bills.quick.snooze"),
      snoozeDay: t("bills.quick.snoozeDay"),
      snoozed: t("bills.quick.snoozed"),
    },
    split: {
      button: t("bills.split.button"),
      title: t("bills.split.title"),
      description: t("bills.split.description"),
      percent: t("bills.split.percent"),
      total: t("bills.split.total"),
      save: t("bills.quick.save"),
      remove: t("bills.split.remove"),
      failed: t("bills.markPaid.failed"),
    },
    repeat: {
      skip: t("bills.recurring.skip", { month: "{month}" }),
      skipped: t("bills.recurring.skipped", { month: "{month}" }),
      ended: t("bills.recurring.ended", { name: "{name}" }),
    },
    labels: formLabels,
    choices: billChoices,
    periodLabels,
    transactionChoices,
    paid: paidControls,
  };
  const monthOf = (dueOn: string) => monthName.format(new Date(`${dueOn}T00:00:00Z`));
  // One view per bill, the same in the counts' panels as in the list below them.
  const views = new Map<string, BillRowView>();
  const viewOf = (bill: Obligation): BillRowView => {
    const made = views.get(bill.id);
    if (made) return made;
    const paidMonths = history.filter((row) => row.obligation_id === bill.id);
    const overdue = daysOverdue(bill, today);
    const isOpen = bill.status !== "paid" && bill.status !== "cancelled";
    const view = billRowView({
      t,
      timezone,
      bill,
      checking: checkingIds.has(bill.id),
      owner: nameOf(bill.responsibleMemberId),
      needsYou: needs.some((item) => item.action?.target === bill.id),
      late: isOpen && overdue > 0 ? t("bills.daysOverdue", { count: overdue }) : null,
      history: paidMonths,
      partRow: partRowOf(bill),
      split: shares.get(bill.id) ?? null,
      nameOf: (memberId) => memberNames.get(memberId) ?? null,
      autopay: autopayIds.has(bill.id),
      canRepeat: admin,
      periods: isOpen
        ? billPeriods(
            { dueOn: bill.dueOn, dueDay: bill.dueDay, recurrence: bill.recurrence ?? null, status: bill.status, amountMinor: bill.amountMinor, currency: bill.currency },
            // A month paid only in part is still due, never shown as paid (HOME-74).
            paidMonths.filter((row) => !isPartRow(row)).map((row) => ({ periodLabel: row.period_label, amountMinor: Number(row.amount_minor), currency: row.currency, paidOn: row.paid_on })),
            givenPeriods.get(bill.id) ?? [],
            undefined,
            PERIODS_BEHIND,
            skips.get(bill.id),
          )
        : [],
      monthOf,
      defaultCurrency: householdCurrency,
    });
    views.set(bill.id, view);
    return view;
  };
  // One object per bill, so a bill's forty payments name it once in what is sent.
  const transactionBill = new Map<string, TransactionBill>(
    obligations.map((o) => [o.id, { id: o.id, name: o.name, currency: o.currency, kind: o.kind, payee: o.payee, responsibleMemberId: o.responsibleMemberId }]),
  );

  // Monthly spend: what each bill came to each month — paid, else the amount
  // given for that month, else the open bill's own (`billedMonths`), so a bill's
  // months chart as soon as they are entered (the owner, 2026-10-21). A trend,
  // not a ledger. Only the amounts in the currency shown are added; any others
  // are counted, never converted or mixed in (story 22-007). A month given
  // ahead (11-010) is not spending yet: the trend runs up to this month.
  const thisMonth = today.slice(0, 7);
  const billed = billedMonths({
    paid: history.map((row) => ({ obligationId: row.obligation_id, periodLabel: row.period_label, amountMinor: Number(row.amount_minor), currency: row.currency, payee: row.payee })),
    given: givenPeriods,
    bills: obligations,
    thisMonth,
  });
  const trendRows = billed.filter((row) => row.currency === currency);
  const otherCurrencyCounts = new Map<string, number>();
  for (const row of billed)
    if (row.currency !== currency) otherCurrencyCounts.set(row.currency, (otherCurrencyCounts.get(row.currency) ?? 0) + 1);
  const byPeriod = new Map<string, number>();
  for (const row of trendRows)
    byPeriod.set(row.periodLabel, (byPeriod.get(row.periodLabel) ?? 0) + row.amountMinor);
  const periods = [...byPeriod.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6);
  const thisPeriod = periods[periods.length - 1]?.[1] ?? 0;
  const lastPeriod = periods[periods.length - 2]?.[1] ?? null;
  const change = lastPeriod
    ? Math.round(((thisPeriod - lastPeriod) / lastPeriod) * 100)
    : null;
  // The same months as lines (the owner, 2026-10-20: "line graph for each type"):
  // six calendar months ending at the newest on record, so a month with nothing
  // shows as a gap, never a guess; the total first, then each bill.
  const lineMonths = (() => {
    const newest = periods[periods.length - 1]?.[0];
    if (!newest) return [] as string[];
    const [year, month] = newest.split("-").map(Number) as [number, number];
    return Array.from({ length: 6 }, (_, back) => {
      const date = new Date(Date.UTC(year, month - 1 - (5 - back), 1));
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    });
  })();
  const spansYears = new Set(lineMonths.map((label) => label.slice(0, 4))).size > 1;
  const monthWords = lineMonths.map((label) =>
    dateTimeFormat(viewer.language, { month: "short", ...(spansYears ? { year: "2-digit" } : {}), timeZone: "UTC" }).format(new Date(`${label}-15T00:00:00Z`)),
  );
  const niceTicks = (values: (number | null)[]) => {
    const peak = Math.max(0, ...values.map((value) => value ?? 0));
    if (peak === 0) return [{ value: 0, text: formatMoney(0, currency) }];
    const rough = peak / 2;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate * 2 >= peak) ?? 10 * magnitude;
    return [0, step, step * 2].map((value) => ({ value, text: formatMoney(value, currency) }));
  };
  const seriesOf = (key: string, name: string, rows: BilledMonth[]): SpendSeries => {
    const byMonth = new Map<string, number>();
    for (const row of rows) byMonth.set(row.periodLabel, (byMonth.get(row.periodLabel) ?? 0) + row.amountMinor);
    const values = lineMonths.map((label) => byMonth.get(label) ?? null);
    return { key, name, values, texts: values.map((value) => (value === null ? null : formatMoney(value, currency))), ticks: niceTicks(values) };
  };
  const billName = new Map(obligations.map((o) => [o.id, o.name]));
  const inWindow = trendRows.filter((row) => lineMonths.includes(row.periodLabel));
  const billSeries = [...new Set(inWindow.map((row) => row.obligationId))]
    .map((id) => seriesOf(id, billName.get(id) ?? inWindow.find((row) => row.obligationId === id)?.payee ?? t("bills.spend.all"), inWindow.filter((row) => row.obligationId === id)))
    .sort((a, b) => b.values.reduce<number>((sum, value) => sum + (value ?? 0), 0) - a.values.reduce<number>((sum, value) => sum + (value ?? 0), 0) || a.name.localeCompare(b.name));
  const spendSeries = [seriesOf("all", t("bills.spend.all"), inWindow), ...billSeries];

  // What each Overview count opens onto: the same real rows the sections
  // below already render (never a second, thinner list invented for the
  // card) — up to a handful, with the original section still there for
  // the rest.
  const metrics: ExpandableMetric[] = active !== "overview" ? [] : [
    {
      label: t("bills.metric.needYou"),
      value: needs.length,
      icon: <IconTile icon={Wallet} tone="attention" size="sm" />,
      details:
        needs.length === 0 ? (
          <MetricDetailEmpty>{t("bills.metric.needYou.empty")}</MetricDetailEmpty>
        ) : (
          <div className="space-y-2.5">
            <ul className="space-y-1">
              {needs.slice(0, 4).map((item) => (
                <AgendaExpandableRow key={item.subjectKey} item={item} timezone={timezone} href="/bills?tab=transactions" markPaid={paidControls?.markPaid} />
              ))}
            </ul>
            {needs.length > 4 ? (
              <PillLink href="/notifications" tone="quiet">
                {t("bills.viewAll", { count: needs.length })}
              </PillLink>
            ) : null}
          </div>
        ),
    },
    {
      label: t("bills.metric.upcoming"),
      value: upcoming.length,
      icon: <IconTile icon={CalendarDays} tone="money" size="sm" />,
      details:
        upcoming.length === 0 ? (
          <MetricDetailEmpty>{t("bills.metric.upcoming.empty")}</MetricDetailEmpty>
        ) : (
          <div className="space-y-2.5">
            <ul className="space-y-1">
              {upcoming.slice(0, 4).map((bill) => (
                <BillRow key={bill.id} view={viewOf(bill)} />
              ))}
            </ul>
            {upcoming.length > 4 ? (
              <PillLink href="/bills" tone="quiet">
                {t("bills.viewAll", { count: upcoming.length })}
              </PillLink>
            ) : null}
          </div>
        ),
    },
    {
      label: t("bills.metric.settled"),
      value: settled.length,
      icon: <IconTile icon={CircleCheck} tone="handled" size="sm" />,
      details:
        settled.length === 0 ? (
          <MetricDetailEmpty>{t("bills.metric.settled.empty")}</MetricDetailEmpty>
        ) : (
          <div className="space-y-2.5">
            <ul className="space-y-1">
              {settled.slice(0, 4).map((bill) => (
                <BillRow key={bill.id} view={viewOf(bill)} />
              ))}
            </ul>
            {settled.length > 4 ? (
              <PillLink href="/bills?tab=transactions" tone="quiet">
                {t("bills.viewAll", { count: settled.length })}
              </PillLink>
            ) : null}
          </div>
        ),
    },
  ];

  return (
    <AppShell {...shell}>
      <div className="space-y-5">
        <header className="wh-rise flex flex-wrap items-end justify-between gap-3">
          <div className="hidden lg:block">
            <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">
              {t("nav.item.bills")}
            </h1>
            <p className="text-sm text-[var(--wh-foreground-muted)]">
              {t("bills.lede")}
            </p>
          </div>
          {/* Add a bill sits on the Upcoming bills line and Add a budget in its card,
              beside what each adds to (the owner, 2026-10-21); a transaction is added here. */}
          {admin && active === "transactions" ? (
            <div className="flex flex-wrap gap-2">
              <AddTransactionButton
                householdId={householdId}
                bills={trackedBills}
                defaultCurrency={householdCurrency}
                labels={formLabels}
                {...transactionChoices}
              />
            </div>
          ) : null}
        </header>

        <details className="rounded-[var(--wh-radius)] bg-[var(--wh-surface)] p-3 shadow-[var(--wh-shadow-card)]" open={isFiltering(filter)}>
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">
            {isFiltering(filter) ? t("bills.filter.showing", { count: upcoming.length + settled.length }) : t("bills.filter.title")}
          </summary>
          <form method="get" action="/bills" className="mt-2 grid gap-3 sm:grid-cols-3">
            {active !== "overview" ? <input type="hidden" name="tab" value={active} /> : null}
            <Select label={t("bills.fact.kind")} name="kind" defaultValue={filter.kind ?? ""}>
              <option value="">{t("bills.filter.any")}</option>
              {[...new Set(obligations.map((o) => o.kind as string))].sort().map((kind) => (
                <option key={kind} value={kind}>
                  {billKindName(t, kind)}
                </option>
              ))}
            </Select>
            <Select label={t("bills.fact.payee")} name="payee" defaultValue={filter.payee ?? ""}>
              <option value="">{t("bills.filter.any")}</option>
              {payeeChoices([...obligations.map((o) => o.payee), ...history.map((row) => row.payee)]).map((payee) => (
                <option key={payee} value={payee}>
                  {payee}
                </option>
              ))}
            </Select>
            <Select label={t("bills.fact.owner")} name="who" defaultValue={filter.who ?? ""}>
              <option value="">{t("bills.filter.anyone")}</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </Select>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
              <Button type="submit">{t("bills.filter.show")}</Button>
              {isFiltering(filter) ? (
                <PillLink href={active === "overview" ? "/bills" : `/bills?tab=${active}`} tone="quiet">
                  {t("bills.filter.clear")}
                </PillLink>
              ) : null}
              <a href={`/bills/export?year=${today.slice(0, 4)}`} download className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-[var(--wh-primary)] underline">
                {t("bills.filter.csv", { year: today.slice(0, 4) })}
              </a>
            </div>
          </form>
        </details>

        {mailHealth ? (
          <Card className="flex items-start gap-3 p-4">
            <Mail
              aria-hidden
              className="mt-0.5 size-5 shrink-0 text-[var(--wh-foreground-muted)]"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm">{mailHealth.message}</p>
              {mailHealth.tone === "needs_action" && admin ? (
                <div className="mt-2">
                  <PillLink href="/settings/connections" tone="primary">
                    {t("bills.mail.fix")}
                  </PillLink>
                </div>
              ) : null}
            </div>
          </Card>
        ) : null}

        <SegmentedControl
          label={t("bills.view")}
          active={active}
          segments={[
            {
              key: "overview",
              label: t("bills.tab.overview"),
              href: "/bills",
              count: needs.length,
            },
            {
              key: "transactions",
              label: t("bills.tab.transactions"),
              href: "/bills?tab=transactions",
            },
            {
              key: "budget",
              label: t("bills.tab.budget"),
              href: "/bills?tab=budget",
              count: budgets.length,
            },
          ]}
        />

        {active === "overview" ? (
          <BillRowsProvider shared={shared}>
            <ExpandableMetricRow metrics={metrics} />

            <section>
              <SectionHeader
                title={t("bills.upcoming")}
                count={upcoming.length}
                // The line always shows, with Add a bill, even before the first bill (the owner, 2026-10-21); the empty state below has no second one.
                action={
                  admin ? (
                    <span className="flex flex-wrap items-center justify-end gap-1.5">
                      {tidy ? (
                        <BillTidyButton
                          householdId={householdId}
                          rows={tidy.rows}
                          groups={tidy.groups}
                          sections={tidy.sections}
                          labels={{
                            open: t("bills.tidy.open"),
                            title: t("bills.tidy.title"),
                            description: t("bills.tidy.description"),
                            same: t("bills.tidy.same"),
                            keepOne: t("bills.tidy.keepOne"),
                            pick: t("bills.tidy.pick"),
                            removeSelected: t("bills.tidy.removeSelected", { count: "{count}" }),
                            confirmTitle: t("bills.tidy.confirmTitle"),
                            confirmDescription: t("bills.tidy.confirmDescription"),
                            noDuplicates: t("bills.tidy.noDuplicates"),
                            remove: formLabels.remove,
                            markSelected: t("bills.tidy.markSelected", { count: "{count}" }),
                            paidTitle: t("bills.tidy.paidTitle"),
                            paidDescription: t("bills.tidy.paidDescription"),
                            paidConfirm: t("bills.tidy.paidConfirm"),
                          }}
                          today={today}
                        />
                      ) : null}
                      <AddBillButton householdId={householdId} defaultCurrency={householdCurrency} labels={formLabels} choices={billChoices} />
                    </span>
                  ) : undefined
                }
              />
              {/* Payments autopay recorded, still Checking, with Undo for the bill's owner or an Admin (11-024). */}
              {(() => {
                const mine = autopayRuns.filter((run) => run.state === "checking" && (admin || run.ownerMemberId === membership.memberId));
                if (mine.length === 0) return null;
                return (
                  <section aria-label={t("bills.autopay.title")} className="mb-3 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2">
                    <ul>
                      {mine.map((run) => (
                        <AutopayRunNote
                          key={run.id}
                          householdId={householdId}
                          runId={run.id}
                          highlight={run.id === autopayFocus}
                          line={t("bills.autopay.run", { name: obligations.find((entry) => entry.id === run.obligationId)?.name ?? "", amount: formatMoney(run.amountMinor, run.currency) })}
                          labels={{ undo: t("bills.markPaid.undo"), undone: t("bills.markPaid.undone"), failed: t("bills.markPaid.failed") }}
                        />
                      ))}
                    </ul>
                  </section>
                );
              })()}
              {upcoming.length === 0 ? (
                <EmptyState
                  icon={Receipt}
                  tone="money"
                  title={t("bills.upcoming.emptyTitle")}
                  description={t("bills.upcoming.emptyLede")}
                />
              ) : (
                <>
                {/* One honest total, its sum shown on a tap (rule 9). */}
                <details className="mb-3 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2.5">
                  <summary className="cursor-pointer text-sm font-medium break-words">{totalLine}</summary>
                  <ul className="mt-2 space-y-1">
                    {total.parts.map((part) => (
                      <li key={part.id} className="flex justify-between gap-3 text-sm">
                        <span className="min-w-0 break-words text-[var(--wh-foreground-muted)]">
                          {part.name}
                          {part.overdue ? ` · ${t("bills.group.overdue")}` : ""}
                        </span>
                        <span className="shrink-0 font-medium">{formatMoney(part.minor, part.currency)}</span>
                      </li>
                    ))}
                  </ul>
                  {total.amountsMissing > 0 ? <p className="mt-2 text-xs text-[var(--wh-foreground-subtle)]">{t("bills.total.notCounted")}</p> : null}
                </details>
                <div className="space-y-4">
                {groupBills(upcoming, today).map((group) => (
                <section key={group.key} aria-label={t(`bills.group.${group.key}`)}>
                  <p className={`mb-1.5 text-xs font-semibold tracking-wide uppercase ${group.key === "overdue" ? "text-[var(--wh-attention)]" : "text-[var(--wh-foreground-subtle)]"}`}>
                    {t(`bills.group.${group.key}`)} · {group.bills.length}
                  </p>
                <Card className="p-2">
                  <ul className="divide-y divide-[var(--wh-border)]">
                    {group.bills.map((bill) => (
                      <BillRow key={bill.id} view={viewOf(bill)} />
                    ))}
                  </ul>
                </Card>
                </section>
                ))}
                </div>
                </>
              )}
            </section>

            {agenda && agenda.anomalies.length > 0 ? (
              <section>
                <SectionHeader
                  title={t("bills.worthALook")}
                  count={agenda.anomalies.length}
                />
                <Card className="p-2">
                  <ul className="divide-y divide-[var(--wh-border)]">
                    {agenda.anomalies.map((item) => (
                      <AgendaExpandableRow
                        key={item.subjectKey}
                        item={item}
                        timezone={timezone}
                        href="/bills?tab=transactions"
                      />
                    ))}
                  </ul>
                </Card>
              </section>
            ) : null}

            <section>
              <Card>
                <p className="text-xs font-semibold tracking-wide text-[var(--wh-foreground-subtle)] uppercase">
                  {t("bills.spend")}
                </p>
                {periods.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--wh-foreground-muted)]">
                    {t("bills.spend.empty")}
                  </p>
                ) : (
                  <>
                    <p className="mt-1 text-2xl font-bold tracking-tight">
                      {formatMoney(thisPeriod, currency)}
                    </p>
                    <p className="text-xs text-[var(--wh-foreground-muted)]">
                      {periods[periods.length - 1]?.[0]}
                    </p>
                    {change !== null ? (
                      <p
                        className={`mt-1 flex items-center gap-1 text-xs font-medium ${change <= 0 ? "text-[var(--wh-handled)]" : "text-[var(--wh-attention)]"}`}
                      >
                        {change <= 0 ? (
                          <TrendingDown aria-hidden className="size-3.5" />
                        ) : (
                          <TrendingUp aria-hidden className="size-3.5" />
                        )}
                        {t("bills.spend.change", { percent: Math.abs(change) })}
                      </p>
                    ) : null}
                    <section className="mt-4" aria-label={t("bills.spend.chart", { count: lineMonths.length })}>
                      <SpendLines months={lineMonths} monthWords={monthWords} series={spendSeries} tableLabel={t("bills.spend.table")} monthHeading={t("bills.spend.month")} />
                    </section>
                    {byKind.length > 0 ? (
                      <section className="mt-4" aria-label={t("bills.year.title", { year: thisYear })}>
                        <p className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{t("bills.year.title", { year: thisYear })}</p>
                        <ul className="divide-y divide-[var(--wh-border)]">
                          {byKind.map((row) => (
                            <li key={`${row.kind}|${row.currency}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                              <span className="min-w-0 break-words">
                                {billKindName(t, row.kind)}
                                <span className="block text-xs text-[var(--wh-foreground-subtle)]">{t("bills.year.payments", { count: row.payments })}</span>
                              </span>
                              <span className="shrink-0 font-medium">{formatMoney(row.minor, row.currency)}</span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}
                  </>
                )}
                {otherCurrencyCounts.size > 0 ? (
                  <p className="mt-2 text-xs text-[var(--wh-foreground-subtle)]">
                    {t("bills.spend.otherCurrencies", {
                      currency,
                      list: paymentsIn(
                        [...otherCurrencyCounts.entries()]
                          .sort(([a], [b]) => a.localeCompare(b))
                          .map(([other, count]) => ({ currency: other, count })),
                      ),
                    })}
                  </p>
                ) : null}
              </Card>
            </section>

            <Card className="flex items-start gap-3 bg-[var(--wh-primary-soft)]/50 p-4">
              <ShieldCheck
                aria-hidden
                className="mt-0.5 size-5 shrink-0 text-[var(--wh-primary)]"
              />
              <p className="text-sm text-[var(--wh-foreground-muted)]">
                {t("bills.payNote")}
              </p>
            </Card>
          </BillRowsProvider>
        ) : null}

        {active === "budget" ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold tracking-wide text-[var(--wh-foreground-subtle)] uppercase">
                {t("bills.budgets")}
              </p>
              {admin ? <AddBudgetButton householdId={householdId} defaultCurrency={householdCurrency} labels={formLabels} /> : null}
            </div>
            {budgets.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--wh-foreground-muted)]">
                {admin ? t("bills.budgets.emptyAdmin") : t("bills.budgets.emptyMember")}
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {budgets.map((budget) => {
                  const v = budgetView({
                    category: budget.category,
                    limitMinor: budget.limitMinor,
                    currency: budget.currency,
                    spentMinor: budget.spentMinor,
                  });
                  const pct = Math.min(100, Math.round((budget.spentMinor / Math.max(1, budget.limitMinor)) * 100));
                  const used = t(`bills.budget.used.${budget.period}`, {
                    spent: formatMoney(budget.spentMinor, budget.currency),
                    limit: formatMoney(budget.limitMinor, budget.currency),
                  });
                  return (
                    <li key={budget.id}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">{(BILL_TYPES as readonly { key: string }[]).some((type) => type.key === budget.category) ? t(`bills.type.${budget.category}` as TranslationKey) : billKindName(t, budget.category)}</p>
                          <p className="text-xs text-[var(--wh-foreground-muted)]">
                            {used} ·{" "}
                            {v.overBy
                              ? t("bills.budget.overBy", { amount: formatMoney(v.overBy, budget.currency) })
                              : t("bills.budget.left", { amount: formatMoney(v.remainingMinor, budget.currency) })}
                          </p>
                        </div>
                        {admin ? (
                          <BudgetRowControls
                            householdId={householdId}
                            budget={{ id: budget.id, category: budget.category, period: budget.period, limitMinor: budget.limitMinor, currency: budget.currency }}
                            labels={formLabels}
                          />
                        ) : null}
                      </div>
                      <div
                        className="mt-1.5 h-1.5 rounded-full bg-[var(--wh-surface-muted)]"
                        role="img"
                        aria-label={t("bills.budget.usedAria", { percent: pct })}
                      >
                        <div
                          className={`h-full rounded-full ${v.overBy ? "bg-[var(--wh-attention)]" : "bg-[var(--wh-primary)]"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      {budget.otherCurrencies.length > 0 ? (
                        <p className="mt-1 text-xs text-[var(--wh-foreground-subtle)]">
                          {t("bills.budget.notCounted", { list: paymentsIn(budget.otherCurrencies) })}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        ) : null}

        {active === "transactions" ? (
          history.length === 0 && settled.length === 0 ? (
            <EmptyState
              icon={Receipt}
              tone="money"
              title={t("bills.transactions.emptyTitle")}
              description={t("bills.transactions.emptyLede")}
            />
          ) : (
            <BillRowsProvider shared={shared}>
              <Card className="p-2">
                <ul className="divide-y divide-[var(--wh-border)]">
                  {shownHistory.slice(0, 40).map((row) => {
                    const bill = transactionBill.get(row.obligation_id) ?? null;
                    return (
                      <TransactionRow
                        key={`${row.obligation_id}-${row.period_label}`}
                        view={transactionRowView({ t, timezone, row, bill, owner: nameOf(row.owner_member_id ?? bill?.responsibleMemberId ?? null) })}
                      />
                    );
                  })}
                </ul>
              </Card>
            </BillRowsProvider>
          )
        ) : null}

        <QuoteCard>{t("bills.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}

/**
 * What a mailbox that is not working says, in the reader's words — the same
 * cases, and the same hours, as the domain's own English (`describeEmailHealth`).
 * An unknown status keeps the domain's English.
 */
function mailHealthWords(t: Translate, status: string, lastSuccessAt: Date | null, now = new Date()): string | null {
  switch (status) {
    case "degraded": {
      if (!lastSuccessAt) return t("bills.mail.trouble");
      const hours = Math.floor((now.getTime() - lastSuccessAt.getTime()) / 3_600_000);
      return t("bills.mail.lastWorked", { count: hours });
    }
    case "error":
      return t("bills.mail.error");
    case "revoked":
      return t("bills.mail.revoked");
    default:
      return null;
  }
}

/** Each non-empty value once, in a stable order, for a picker's options. */
function distinct(values: (string | null | undefined)[]): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value?.trim())))).sort((a, b) => a.localeCompare(b));
}

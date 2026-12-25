"use client";

import { CircleCheck, Receipt, Wallet } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";

import { ExpandableRow } from "@wonderhome/core/ui/expandable-row";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { Badge, PillLink } from "@wonderhome/core/ui/pill";

import { BillAutopaySwitch } from "../_components/bill-autopay-control";
import { QuickFix, SnoozeBillReminder, type QuickFixLabels } from "../_components/bill-quick-fix";
import { BillRepeatControls } from "../_components/bill-repeat-controls";
import { BillSplitControl } from "../_components/bill-split-control";
import {
  BillPeriodButton,
  EditTransactionControl,
  ObligationRowControls,
  RemoveTransactionControl,
  type BillChoices,
  type BillFormLabels,
  type BillPeriodLabels,
} from "../_components/finance-forms";
import { MarkBillPaidButton, type MarkPaidLabels } from "../_components/mark-bill-paid-button";
import { MarkBillUnpaidButton } from "../_components/mark-bill-unpaid-button";
import type { BillRowView, BillRowWords, TransactionRowView } from "./bill-row-view";

export type PaidControls = {
  markPaid: { householdId: string; today: string; currency: string; exponent: number; labels: MarkPaidLabels };
  payers: { id: string; name: string }[];
  unpaid: { button: string; done: string; failed: string };
};

/** What every row on the page has in common, sent once. */
export type BillRowsShared = {
  householdId: string;
  admin: boolean;
  /** The household's today, YYYY-MM-DD. */
  today: string;
  words: BillRowWords;
  quick: QuickFixLabels;
  split: { button: string; title: string; description: string; percent: string; total: string; save: string; remove: string; failed: string };
  /** With `{month}`; `ended` with `{name}`. */
  repeat: { skip: string; skipped: string; ended: string };
  labels: BillFormLabels;
  choices: BillChoices;
  periodLabels: BillPeriodLabels;
  transactionChoices: { members: { id: string; displayName: string }[]; payeeOptions: string[]; kindOptions: string[] };
  /** "Mark paid" and "Mark as unpaid", for whoever may change a bill; null for everyone else. */
  paid: PaidControls | null;
};

const Shared = createContext<BillRowsShared | null>(null);

function useShared(): BillRowsShared {
  const shared = useContext(Shared);
  if (!shared) throw new Error("A bill row is drawn inside BillRowsProvider");
  return shared;
}

export function BillRowsProvider({ shared, children }: { shared: BillRowsShared; children: ReactNode }) {
  return <Shared.Provider value={shared}>{children}</Shared.Provider>;
}

function Fact({ label, value, fix }: { label: string; value: string | null; fix?: ReactNode }) {
  if (!value && !fix) return null;
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{label}</dt>
      <dd className="flex flex-wrap items-center gap-x-1 text-sm capitalize">
        <span>{value ?? "—"}</span>
        {fix}
      </dd>
    </div>
  );
}

/**
 * One thing to do per row (rules 4 and 14). WonderHome can't pay a bill, so
 * the old "Pay" (which only opened HomeTalk) is now "Mark paid": recording a
 * payment made elsewhere, at once, with Undo.
 */
function BillAction({ view }: { view: BillRowView }) {
  const { householdId, paid, words } = useShared();
  const { bill } = view;
  if (view.status === "paid") return paid ? <MarkBillUnpaidButton householdId={householdId} obligationId={bill.id} billName={bill.name} labels={paid.unpaid} /> : null;
  if (paid)
    return (
      <MarkBillPaidButton
        householdId={householdId}
        obligationId={bill.id}
        billName={bill.name}
        today={paid.markPaid.today}
        amountMinor={view.leftMinor}
        paidLine={view.paidLine}
        currency={bill.currency ?? paid.markPaid.currency}
        exponent={view.exponent}
        labels={paid.markPaid.labels}
        members={paid.payers}
        defaultPayerId={bill.responsibleMemberId}
        tone={view.needsYou || view.status !== "scheduled" ? "primary" : "quiet"}
      />
    );
  if (view.status === "scheduled") return <Badge tone="handled">{words["bills.arranged"]}</Badge>;
  return (
    <PillLink href="/bills?tab=transactions" tone="quiet">
      {words["bills.open"]}
    </PillLink>
  );
}

export function BillRow({ view }: { view: BillRowView }) {
  const { words, paid } = useShared();
  return (
    <ExpandableRow
      summary={
        <>
          <IconTile icon={Wallet} tone="money" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium break-words">
              {view.bill.name}
              {view.checking ? (
                <Badge tone="attention" className="ml-2 align-middle">
                  {words["homesend.history.checking"]}
                </Badge>
              ) : null}
              {view.autopay ? (
                <Badge tone="neutral" className="ml-2 align-middle">
                  {words["bills.autopay.badge"]}
                </Badge>
              ) : null}
            </span>
            <span className="block text-xs text-[var(--wh-foreground-subtle)]">
              {view.late ? <span className="font-medium text-[var(--wh-attention)]">{view.late} · </span> : null}
              {view.line}
            </span>
          </span>
        </>
      }
      trailing={
        view.status === "paid" && !paid ? undefined : (
          <span className="shrink-0">
            <BillAction view={view} />
          </span>
        )
      }
    >
      <BillDetail view={view} />
    </ExpandableRow>
  );
}

/** Everything about the bill and everything that can be done to it (rules 12 and 21), drawn once the row is opened. */
function BillDetail({ view }: { view: BillRowView }) {
  const { householdId, admin, today, words, quick, split, repeat, labels, choices, periodLabels, paid } = useShared();
  const { bill } = view;
  const open = view.status !== "paid" && view.status !== "cancelled";
  // Fix one thing in place (11-023): an Admin, on a bill still to pay.
  const fixable = paid && open ? paid : null;
  const fix = (label: string, field: Parameters<typeof QuickFix>[0]["field"]) => <QuickFix householdId={householdId} obligationId={bill.id} label={label} field={field} labels={quick} />;
  const month = view.repeatMonth ?? "";

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        <Fact label={words["bills.fact.kind"]} value={view.kindWord} />
        <Fact label={words["bills.fact.status"]} value={view.statusWord} />
        <Fact label={words["bills.fact.repeats"]} value={view.repeats} />
        <Fact label={words["bills.fact.payee"]} value={bill.payee} />
        <Fact label={words["bills.fact.owner"]} value={view.owner} fix={fixable ? fix(words["bills.fact.owner"], { kind: "owner", value: bill.responsibleMemberId ?? null, members: fixable.payers }) : null} />
        <Fact label={words["bills.fact.due"]} value={view.dueWord} fix={fixable ? fix(words["bills.fact.due"], { kind: "dueOn", value: bill.dueOn }) : null} />
        <Fact
          label={words["bills.fact.amount"]}
          value={view.amountWord}
          fix={fixable ? fix(words["bills.fact.amount"], { kind: "amount", value: bill.amountMinor, currency: bill.currency ?? fixable.markPaid.currency, exponent: view.exponent }) : null}
        />
      </dl>
      {open ? <SnoozeBillReminder householdId={householdId} obligationId={bill.id} today={today} labels={quick} /> : null}
      {view.splitLine ? (
        <p className="text-sm">
          <span className="font-medium">{words["bills.split.label"]}: </span>
          {view.splitLine}
        </p>
      ) : null}
      {fixable && fixable.payers.length > 1 ? <BillSplitControl householdId={householdId} obligationId={bill.id} billName={bill.name} adults={fixable.payers} current={view.split} labels={split} /> : null}
      {admin && open ? (
        <BillAutopaySwitch
          householdId={householdId}
          obligationId={bill.id}
          on={view.autopay}
          labels={{ on: words["bills.autopay.on"], off: words["bills.autopay.off"], hint: words["bills.autopay.hint"], failed: words["bills.markPaid.failed"] }}
        />
      ) : null}
      {view.repeatMonth ? (
        <BillRepeatControls
          householdId={householdId}
          obligationId={bill.id}
          labels={{
            skip: repeat.skip.replace("{month}", () => month),
            skipped: repeat.skipped.replace("{month}", () => month),
            end: words["bills.recurring.end"],
            ended: repeat.ended.replace("{name}", () => bill.name),
            undo: words["bills.markPaid.undo"],
            undone: words["bills.markPaid.undone"],
            failed: words["bills.markPaid.failed"],
          }}
        />
      ) : null}
      {view.periods.length > 0 ? (
        <div>
          <p className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{words["bills.periods.title"]}</p>
          <ul className="divide-y divide-[var(--wh-border)] rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3">
            {view.periods.map((period) => (
              <li key={period.key} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{period.month}</span>
                  <span className="block text-xs text-[var(--wh-foreground-subtle)]">{period.line}</span>
                </span>
                <span
                  className={`shrink-0 text-right text-sm ${period.amountMinor !== null ? "font-medium" : period.state === "earlier" ? "font-medium text-[var(--wh-attention)]" : "text-[var(--wh-foreground-muted)]"}`}
                >
                  {period.amount}
                </span>
                {period.state === "skipped" ? null : period.state === "paid" ? (
                  <CircleCheck aria-hidden className="size-4 shrink-0 text-[var(--wh-handled)]" />
                ) : admin ? (
                  <BillPeriodButton
                    householdId={householdId}
                    obligationId={bill.id}
                    billName={bill.name}
                    periodLabel={period.key}
                    month={period.month}
                    amountMinor={period.amountMinor}
                    suggestedMinor={period.usualMinor}
                    currency={period.currency}
                    given={period.given}
                    labels={periodLabels}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.recorded.length > 0 ? (
        <div>
          <p className="mb-1.5 text-xs font-semibold tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{words["bills.recordedPeriods"]}</p>
          <ul className="space-y-1">
            {view.recorded.map(([period, amount]) => (
              <li key={period} className="flex justify-between text-sm">
                <span className="text-[var(--wh-foreground-muted)]">{period}</span>
                <span className="font-medium">{amount}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {admin ? <ObligationRowControls householdId={householdId} bill={bill} labels={labels} choices={choices} removeDetail={view.removeDetail} paymentsKept={view.recorded.length > 0} /> : null}
      {/* The whole record — every payment, where it came from, files, changes (11-021). */}
      <PillLink href={`/bills/${bill.id}`} tone="quiet">
        {words["bills.record.open"]}
      </PillLink>
    </div>
  );
}

export function TransactionRow({ view }: { view: TransactionRowView }) {
  const { householdId, admin, words, labels, transactionChoices } = useShared();
  return (
    <ExpandableRow
      summary={
        <>
          <IconTile icon={Receipt} tone="money" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{view.name}</span>
            <span className="block text-xs text-[var(--wh-foreground-subtle)]">{view.line}</span>
          </span>
          <span className="shrink-0">
            <Badge>{view.amount}</Badge>
          </span>
        </>
      }
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          <Fact label={words["bills.fact.period"]} value={view.transaction.periodLabel} />
          <Fact label={words["bills.fact.amount"]} value={view.amount} />
          <Fact label={words["bills.fact.kind"]} value={view.kind} />
          <Fact label={words["bills.fact.payee"]} value={view.payee} />
          <Fact label={words["bills.fact.owner"]} value={view.owner} />
          <Fact label={words["bills.fact.paidOn"]} value={view.paidOn} />
          <Fact label={words["bills.markPaid.paidWith"]} value={view.paidWith} />
          <Fact label={words["bills.fact.partOf"]} value={view.partOf} />
        </dl>
        {admin && view.bill ? (
          <div className="flex flex-wrap gap-2">
            <EditTransactionControl householdId={householdId} bill={view.bill} transaction={view.transaction} labels={labels} {...transactionChoices} />
            <RemoveTransactionControl householdId={householdId} transaction={view.transaction} label={view.bill.name} labels={labels} />
          </div>
        ) : null}
      </div>
    </ExpandableRow>
  );
}

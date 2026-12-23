import { describe as featureLabel } from "./entitlements";
import { formatMoney } from "./money";
import { numberFormat } from "../lib/intl";

/**
 * The pure half of plan editing: validation, the badge, the sentences about
 * prices and limits, and a plan's features as members read them. Nothing here
 * touches a database, so the platform-admin editor (a client component) runs
 * the very same code the server does.
 */

/** "₹299", "₹349.50" — whole amounts without the paise, like the member plan page. */
export function formatPlanPrice(amount: number, currency = "INR"): string {
  return Number.isInteger(amount)
    ? numberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(amount)
    : formatMoney(amount, currency);
}

export const PLAN_CURRENCY = "INR";
export type Interval = "month" | "year";

export type PlanFeatureRow = { featureKey: string; enabled: boolean; limit: number | null; period: "day" | "month" | "year" | "forever" };
export type PlanSnapshot = {
  key: string;
  name: string;
  description: string | null;
  requiresPayment: boolean;
  active: boolean;
  monthly: number | null;
  yearly: number | null;
  features: PlanFeatureRow[];
};

/** "349", "349.5" and "349.50" are amounts; "-1", "3.499", "1,000" and "₹5" are not. */
export function parseAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(trimmed)) return null;
  return Number(trimmed);
}

export type PlanEdit = {
  name: string;
  description: string | null;
  monthly: number | null;
  yearly: number | null;
  features: { featureKey: string; enabled: boolean; limit: number | null }[];
  /** Whether members pay for this plan through a checkout. Left out, it stays as it is. */
  requiresPayment?: boolean;
};

export type PlanBadge = "free" | "earlyAccess" | "paid";

/** Free only when nothing is charged; a priced plan is "Paid", or early access until payments open. */
export function planBadge(plan: Pick<PlanSnapshot, "requiresPayment" | "monthly" | "yearly">): PlanBadge {
  const priced = (plan.monthly ?? 0) > 0 || (plan.yearly ?? 0) > 0;
  if (!priced) return "free";
  return plan.requiresPayment ? "paid" : "earlyAccess";
}

/** The yearly price against twelve monthly payments, in words. */
export function yearlySavingWords(monthly: number | null, yearly: number | null, currency = PLAN_CURRENCY): string | null {
  if (monthly === null || yearly === null || monthly <= 0) return null;
  const twelve = Math.round(monthly * 12 * 100) / 100;
  if (yearly >= twelve) return `A year costs ${formatPlanPrice(yearly, currency)} — no saving over twelve months at ${formatPlanPrice(twelve, currency)}.`;
  const percent = Math.round((1 - yearly / twelve) * 100);
  return `A year costs ${formatPlanPrice(yearly, currency)} against ${formatPlanPrice(twelve, currency)} for twelve months — members save ${percent}%.`;
}

export type FeatureLine = { featureKey: string; label: string; enabled: boolean; limit: number | null; value: string };

const PERIOD_WORDS: Record<PlanFeatureRow["period"], string> = { day: "a day", month: "a month", year: "a year", forever: "" };

/**
 * A plan's features as members read them: the member-facing label (never the
 * raw key) and "Included" or "200 a month". The member plan page and the
 * platform preview both call this, so they cannot disagree.
 */
export function featureLines(rows: readonly PlanFeatureRow[]): FeatureLine[] {
  return rows.map((row) => ({
    featureKey: row.featureKey,
    label: featureLabel(row.featureKey),
    enabled: row.enabled,
    limit: row.limit,
    value: row.limit === null ? "Included" : `${row.limit.toLocaleString("en-IN")} ${PERIOD_WORDS[row.period] || "in all"}`.trim(),
  }));
}
export const limitWords = (row: { enabled: boolean; limit: number | null }) => (!row.enabled ? "off" : row.limit === null ? "unlimited" : `${row.limit.toLocaleString("en-IN")} a month`);


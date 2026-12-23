import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { HomeAssessment } from "@wonderhome/core/home/assessment";

vi.mock("../_lib/session", () => ({ formatDate: () => "23 December" }));
vi.mock("./agenda-row", () => ({ actionLabelFor: (action: string) => action, presentationFor: () => ({ icon: () => null, tone: "money", href: "/bills" }) }));
vi.mock("./mark-bill-paid-button", () => ({ MarkBillPaidButton: () => <button type="button">Mark paid</button> }));
vi.mock("./school-check-in-button", () => ({ SchoolCheckInButton: () => <button type="button">Check in</button> }));

const { AgendaExpandableRow } = await import("./agenda-expandable-row");

const item = (action: string) => ({ subjectKey: "bill.1", title: "Electricity", status: "at_risk", riskLevel: "high", notable: true, reason: "Due tomorrow.", dueOn: null, action: { action, target: "1" } }) as unknown as HomeAssessment;

/** What sits inside the row's own toggle button. */
const toggle = (html: string) => /<button[^>]*aria-expanded[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1] ?? "";

// A control nested in the row's button made the browser discard the server's page and draw Home and Bills twice (2026-12-23).
describe("an agenda row's own control", () => {
  it.each([
    ["Mark paid", "pay_bill", { markPaid: { householdId: "h", today: "2026-12-23", currency: "INR", exponent: 2, labels: {} as never } }],
    ["Check in", "check_with_child", { householdId: "h" }],
    ["order", "order", {}],
  ])("%s sits beside the toggle, never inside it", (words, action, props) => {
    const html = renderToStaticMarkup(<AgendaExpandableRow item={item(action)} timezone="Asia/Kolkata" {...props} />);
    expect(html).toContain(words);
    expect(toggle(html)).toContain("Electricity");
    expect(toggle(html)).not.toMatch(/<(a|button)\b/);
    expect(toggle(html)).not.toContain(words);
  });
});

import { decideAutonomy, type AutonomyMode, type ProposedAction } from "../household/autonomy";
import { can, type Permission, type PermissionContext } from "../identity/permissions";
import { allergyPhrase, type AllergyStop } from "../meals/allergy";
import { WHAT_I_CAN_DO, disposeIntent, isConsequential, type HouseholdIntent } from "./intent";
import { consentTier, confirmReasonFor, decideForRequest } from "./consent";
import { linkTo } from "./reply-format";
import { screenFor } from "./screens";

/**
 * From intent to proposal (story 04-004).
 *
 * This is the boundary the whole AI architecture rests on: an intent is what
 * someone asked for, and a proposal is what the system is prepared to do about
 * it. Between the two sit permission, autonomy policy and entitlement — checked
 * deterministically, here, with no reference to what any model concluded.
 *
 * `CLAUDE.md` puts it plainly: an LLM response is never authorization. This
 * module is where that stops being a slogan.
 */

export type ProposalContext = {
  actor: PermissionContext;
  /** Autonomy configured for the outcome this intent touches. */
  autonomy: AutonomyMode;
  /** Whether the household's plan includes the feature the intent needs. */
  entitled: boolean;
  /**
   * Who is asking for it (HomeBrain 4.0 §3.9). A person's own request in the
   * conversation is consented to by asking (`consent.ts`); anything else —
   * and anything absent this — follows the autonomy setting alone.
   */
  requestedBy?: "person" | "agent";
  /** "Ask before acting on what I say" (Settings → AI Assistant): every act becomes a question first. */
  confirmRequested?: boolean;
  /** Money or health kept on "Wait for review" (Settings → AI Assistant, decision 2): a bill or appointment is asked first. */
  moneyHealthReview?: Partial<Record<"money" | "health", boolean>>;
};

export type ActionPreview = {
  /** One line the person can check before anything happens. */
  summary: string;
  /** What would change, named plainly. */
  changes: string[];
  /** Why WonderHome thinks this is right. */
  because: string;
  reversible: boolean;
};

export type Proposal =
  | { kind: "clarify"; question: string }
  | { kind: "refused"; reason: string }
  | { kind: "answer"; summary: string }
  | { kind: "prepared"; preview: ActionPreview }
  | { kind: "needs_approval"; preview: ActionPreview }
  | { kind: "executed"; preview: ActionPreview };

/** The permission each action requires. Absent means no special permission. */
const REQUIRED_PERMISSION: Partial<Record<HouseholdIntent["action"], Permission>> = {
  make_payment: "finance.pay",
  // Recording bills is the Admins' (RLS: obligations are written by an Admin), who hold finance.pay; nothing is paid.
  add_bill: "finance.pay",
  record_bill_payment: "finance.pay",
  set_bill_amount: "finance.pay",
  assign_responsibility: "responsibilities.manage",
  adjust_schedule: "responsibilities.manage",
  order_items: "finance.view",
  record_health_appointment: "health.manage",
  log_health_issue: "health.manage",
  resolve_health_issue: "health.manage",
  log_vital: "health.manage",
  set_fitness_goal: "health.manage",
};

/** How an action maps onto the autonomy model's notion of what it does. */
const ACTION_KIND: Record<HouseholdIntent["action"], ProposedAction["kind"]> = {
  record_absence: "schedule",
  add_to_list: "draft",
  ask_status: "read",
  // Always allowed to run: what each proposed step inside the run may
  // actually do is gated per step, by the real tool registry.
  check_agents: "read",
  plan_event: "schedule",
  // A meal on the plan is like an absence: it shapes someone's day, so it
  // follows the meals outcome's own autonomy setting.
  plan_meal: "schedule",
  // A reminder to the speaker themself: nobody else is told anything, and it
  // can be cancelled — as harmless as a note.
  set_reminder: "draft",
  stop_reminder: "draft",
  // Taking something off the list, ticking off homework and logging a
  // repair are the household's own low-stakes records, each undoable on its
  // screen — as harmless as adding to the list.
  remove_from_list: "draft",
  // What is at home is a fact others plan from, so changing it follows the
  // groceries outcome's own autonomy — asked first unless the household
  // chose to let it happen (Groceries design D6).
  set_stock: "schedule",
  use_stock: "schedule",
  mark_bought: "schedule",
  complete_school_item: "draft",
  raise_service_request: "draft",
  adjust_schedule: "schedule",
  // Only a HomeSend item waiting for a person: nothing reaches a domain
  // table until someone confirms it there, so it is as harmless as a note.
  file_with_homesend: "draft",
  // An answer put onto a HomeSend item that still waits there: no domain table is touched.
  complete_homesend_item: "draft",
  // An answer about an entry HomeSend already added as Checking: it corrects
  // that one record, the sender's own, undoable with the entry; never a
  // payment, a permission or anything else.
  check_homesend_entry: "draft",
  correct_entry: "draft",
  // Only asks about items that still wait in HomeSend.
  fill_homesend_details: "draft",
  set_preference: "draft",
  make_payment: "payment",
  // A bill on the list, a month marked paid and an amount noted are the
  // household's own records, each undoable on Bills — never a payment.
  add_bill: "schedule",
  record_bill_payment: "schedule",
  set_bill_amount: "schedule",
  order_items: "order",
  assign_responsibility: "permission_change",
  record_health_appointment: "schedule",
  log_health_issue: "draft",
  resolve_health_issue: "draft",
  // "draft" is the right autonomy kind for a personal health note: low-stakes,
  // self-directed, reversible — the executor writes it for real, but the
  // autonomy gate stays harmless rather than treating it like a payment.
  log_vital: "draft",
  set_fitness_goal: "draft",
  // HomePlaces looks places up; nothing in the household changes.
  find_places: "read",
  // Opening a screen reads nothing and changes nothing.
  open_screen: "read",
  greet: "read",
  unknown: "read",
};

/** What the assistant says to a hello, a thank-you or "what can you do?". Warm, short, and an invitation. */
export function greetingFor(intent: HouseholdIntent): string {
  switch (intent.parameters.kind) {
    case "thanks":
      return "Any time. I am here whenever the household needs something.";
    case "help":
      return `Here is what I can do today. ${WHAT_I_CAN_DO} Anything that spends money or changes who can act always waits for your OK. The ${linkTo("/help", "user guide")} has the longer version.`;
    default:
      // Short, with the one line on what to do (the owner, 2026-11-22: "hello" on WhatsApp).
      return "Hello! Send me anything — a bill, a school notice, a reminder — or ask what's coming up.";
  }
}

/** The permission this request needs of this person, or null. An adult may move an event that is theirs or nobody's, as on its page. */
function permissionFor(intent: HouseholdIntent, actor: PermissionContext) {
  if (intent.action === "adjust_schedule" && actor.memberType === "adult" && intent.parameters.ownEvent === true) return null;
  return REQUIRED_PERMISSION[intent.action] ?? null;
}

/**
 * Whether this person may not make this change whichever record it turns out to
 * be, so they are told so and never first asked "which one?". An adult's move
 * waits for grounding: the event may be their own.
 */
export function neverTheirs(intent: HouseholdIntent, actor: PermissionContext): boolean {
  if (intent.action === "adjust_schedule") return actor.memberType !== "adult" && !can(actor, "responsibilities.manage");
  return intent.action === "assign_responsibility" && !can(actor, "responsibilities.manage");
}

export function proposeFromIntent(intent: HouseholdIntent, context: ProposalContext): Proposal {
  // A hello is not a request, and needs no plan, permission or policy.
  if (intent.action === "greet") {
    return { kind: "answer", summary: greetingFor(intent) };
  }

  // What this person can never do is refused before any question about it:
  // a child asking to pay a bill is told no, not asked which bill (a real
  // model once left the details out and the child got "which bill, and for
  // how much?"). Entitlement still waits until after clarification — an
  // ambiguous request is not an entitlement question — but who is asking is
  // known before anything is asked. A feature outside the plan still says so
  // first, as it always has.
  const required = permissionFor(intent, context.actor);
  if (context.entitled && required && !can(context.actor, required)) {
    return { kind: "refused", reason: refusalFor(intent) };
  }

  const disposition = disposeIntent(intent);
  if (disposition.kind === "clarify") {
    return { kind: "clarify", question: disposition.question };
  }

  // Entitlement before permission: a feature the household does not have is not
  // a permission problem, and saying so is clearer than a refusal that sounds
  // like distrust.
  if (!context.entitled) {
    return {
      kind: "refused",
      reason: "That is not part of your current plan.",
    };
  }

  if (required && !can(context.actor, required)) {
    return { kind: "refused", reason: refusalFor(intent) };
  }

  if (intent.action === "find_places") {
    return { kind: "answer", summary: "Here are some places that fit." };
  }

  if (intent.action === "open_screen") {
    const screen = screenFor(intent.parameters.screen);
    return { kind: "answer", summary: screen ? `Opening ${screen.label}.` : "Which screen would you like?" };
  }

  if (intent.action === "ask_status") {
    return { kind: "answer", summary: `Here is what I know about ${describeTarget(intent)}.` };
  }

  const action: ProposedAction = {
    outcomeKey: intent.target.reference ?? intent.action,
    kind: ACTION_KIND[intent.action],
    reversible: isReversible(intent),
  };

  const decision =
    context.requestedBy === "person"
      ? decideForRequest({ tier: consentTier(intent, context.actor, { moneyHealthReview: context.moneyHealthReview }), mode: context.autonomy, action, confirmRequested: context.confirmRequested === true, confirmReason: confirmReasonFor(intent.action) })
      : decideAutonomy(context.autonomy, action);
  const preview = buildPreview(intent, decision.reason, action.reversible);

  // Asked first whoever says it and however much the household lets HomeTalk do: a dish someone must not eat.
  if (decision.outcome === "execute" && plannedAllergy(intent)) {
    return { kind: "needs_approval", preview: { ...preview, because: "Someone at home must not eat what is in it, so I'm checking first." } };
  }

  switch (decision.outcome) {
    case "needs_approval":
      return { kind: "needs_approval", preview };
    case "execute":
      // A child's or helper's request never writes on its own (the owner,
      // 2026-10-20): it is shown, and an adult gives the final OK
      // (`referral.ts`), whatever the household's autonomy says.
      if (context.requestedBy === "person" && (context.actor.memberType === "child" || context.actor.memberType === "helper")) {
        return { kind: "needs_approval", preview: { ...preview, because: "A grown-up gives the final OK before anything is added." } };
      }
      return { kind: "executed", preview };
  }
}

/** Whom grounding found a planned dish is not safe for (`meals/allergy-check.ts`). */
function plannedAllergy(intent: HouseholdIntent): (AllergyStop & { discreet?: boolean }) | null {
  const allergy = intent.action === "plan_meal" ? (intent.parameters.allergy as (Partial<AllergyStop> & { discreet?: boolean }) | undefined) : undefined;
  return allergy?.key && allergy.hits && allergy.hits.length > 0 ? { hits: allergy.hits, key: allergy.key, discreet: allergy.discreet } : null;
}

export function buildPreview(
  intent: HouseholdIntent,
  because: string,
  reversible: boolean,
): ActionPreview {
  return {
    summary: summarize(intent),
    changes: describeChanges(intent),
    because,
    reversible,
  };
}

/**
 * The grounded value when grounding produced one (Wave 4): the member's
 * name as the household has it, the resolved day with its date — so what a
 * person approves names exactly what will be written, never the raw words.
 */
function groundedName(intent: HouseholdIntent, fallback: string): string {
  return typeof intent.parameters.memberName === "string" ? intent.parameters.memberName : (intent.target.reference ?? fallback);
}

function groundedWhen(intent: HouseholdIntent, key: string): string {
  const resolved = intent.parameters[`${key}Resolved`] as { label?: unknown } | undefined;
  if (resolved && typeof resolved.label === "string") {
    return /^(?:today|tonight|tomorrow|yesterday|this|next)\b/.test(resolved.label) ? resolved.label : `on ${resolved.label}`;
  }
  return String(intent.parameters[key] ?? "");
}

function summarize(intent: HouseholdIntent): string {
  switch (intent.action) {
    case "record_absence":
      return `Record that ${groundedName(intent, "someone")} is away ${groundedWhen(intent, "when")}`.trim();
    case "add_to_list": {
      const items = listItems(intent);
      const what = items.length > 0 ? joinWords(items) : "an item";
      return typeof intent.parameters.forMeal === "string"
        ? `Add what ${intent.parameters.forMeal} needs to the ${intent.target.reference ?? "list"}: ${what}`
        : `Add ${what} to the ${intent.target.reference ?? "list"}`;
    }
    case "remove_from_list": {
      const items = listItems(intent);
      return `Take ${items.length > 0 ? joinWords(items) : "that"} off the shopping list`;
    }
    case "set_stock":
      return `Record what is at home: ${joinWords(listItems(intent))}`;
    case "use_stock":
      return `Take what was used off what is at home: ${joinWords(listItems(intent))}`;
    case "mark_bought":
      return `Record what was bought: ${joinWords(listItems(intent))}`;
    case "complete_school_item":
      return `Mark ${typeof intent.parameters.childName === "string" ? `${intent.parameters.childName}'s ` : ""}${String(intent.parameters.title ?? "that")} done`;
    case "raise_service_request":
      return `Log a service request${typeof intent.parameters.assetName === "string" ? ` for the ${intent.parameters.assetName.toLowerCase()}` : ""}`;
    case "plan_meal":
      {
        const allergy = plannedAllergy(intent);
        return `Plan ${String(intent.parameters.mealName ?? intent.parameters.what ?? "a meal")} for ${String(intent.parameters.slot ?? "dinner")} ${groundedWhen(intent, intent.parameters.windowResolved ? "window" : "when")}`.trim() + (allergy ? `, though it is ${allergyPhrase(allergy.hits, allergy.discreet)}` : "");
      }
    case "set_reminder":
      {
        const at = intent.parameters.remindAtResolved as { day?: string; time?: string } | undefined;
        const when = at?.day && at.time ? `${at.day} at ${at.time}` : `${groundedWhen(intent, "when")}${typeof intent.parameters.time === "string" ? ` at ${intent.parameters.time}` : ""}`;
        // A dated thing named in it is recorded too (2026-11-22, `homebrain/dated-reminder.ts`).
        if (intent.parameters.recordsThing === true) return `Add ${String(intent.parameters.what ?? "it")} to the calendar and remind you ${when}`.replace(/\s+/g, " ");
        return `Remind you ${when} to ${String(intent.parameters.what ?? "do that")}`.replace(/\s+/g, " ");
      }
    case "stop_reminder":
      return `Stop the reminder to ${String(intent.parameters.title ?? intent.parameters.what ?? "do that")}`;
    case "plan_event":
      if (typeof intent.parameters.what === "string" && intent.parameters.protected === true) {
        return `Keep ${intent.parameters.windowResolved ? groundedWhen(intent, "window").replace(/^on /, "") : String(intent.parameters.window ?? "that time")} free for ${intent.parameters.what}`;
      }
      {
        const when = intent.parameters.windowResolved ? groundedWhen(intent, "window").replace(/^on /, "") : String(intent.parameters.window ?? "the family");
        const what = typeof intent.parameters.what === "string" && intent.parameters.what.trim() ? intent.parameters.what.trim().replace(/^(?:a|an|some)\s+/i, "") : null;
        const guests = Array.isArray(intent.parameters.guests) && intent.parameters.guests.length > 0 ? ` with ${joinWords((intent.parameters.guests as unknown[]).map(String))}` : "";
        return what ? `Put ${what} on the calendar for ${when}${guests}` : `Plan something for ${when}${guests}`;
      }
    case "adjust_schedule":
      if (typeof intent.parameters.schoolItemId === "string") {
        return `Move ${typeof intent.parameters.childName === "string" ? `${intent.parameters.childName}'s ` : ""}${String(intent.parameters.title ?? "that")} to ${intent.parameters.toResolved ? groundedWhen(intent, "to").replace(/^on /, "") : String(intent.parameters.to ?? "a new day")}`;
      }
      if (typeof intent.parameters.movedTo === "string") {
        return `Move ${String(intent.parameters.title ?? "that")} from ${String(intent.parameters.movedFrom)} to ${intent.parameters.movedTo}`;
      }
      return `Move ${intent.target.reference ?? "that"} to ${intent.parameters.toResolved ? groundedWhen(intent, "to").replace(/^on /, "") : String(intent.parameters.to ?? "a new time")}`;
    case "set_preference":
      return `Remember that ${intent.utterance.replace(/\.$/, "")}`;
    case "file_with_homesend":
      return "Put it in HomeSend for you to check";
    case "complete_homesend_item":
      return "Add your answer to what's waiting in HomeSend";
    case "check_homesend_entry":
      return "Use your answer to check what HomeSend added";
    case "correct_entry":
      return "Fix your most recent entry";
    case "fill_homesend_details":
      return "Fill in what's waiting in HomeSend";
    case "make_payment":
      return `Pay the ${typeof intent.parameters.billLabel === "string" ? intent.parameters.billLabel : (intent.target.reference ?? "bill")}`;
    case "add_bill": {
      const amount = typeof intent.parameters.amount === "number" ? ` of ${intent.parameters.amount.toLocaleString("en-IN")}` : "";
      const day = typeof intent.parameters.dueDay === "number" ? `, due on the ${ordinal(intent.parameters.dueDay)}` : "";
      const how = intent.parameters.recurrence === "quarterly" ? " every three months" : intent.parameters.recurrence === "yearly" ? " every year" : intent.parameters.recurrence === "monthly" ? " every month" : "";
      return `Add the ${String(intent.parameters.what ?? intent.target.reference ?? "new")} bill${amount}${day}${how}`;
    }
    case "record_bill_payment":
      return `Mark the ${String(intent.parameters.billLabel ?? intent.target.reference ?? "bill").replace(/\s+bill$/i, "")} bill paid${typeof intent.parameters.amount === "number" ? ` (${intent.parameters.amount.toLocaleString("en-IN")})` : ""}`;
    case "set_bill_amount":
      return `Note ${intent.parameters.period === "next" ? "next month's" : "this month's"} ${String(intent.parameters.billLabel ?? intent.target.reference ?? "bill").replace(/\s+bill$/i, "")} bill as ${typeof intent.parameters.amount === "number" ? intent.parameters.amount.toLocaleString("en-IN") : "that amount"}`;
    case "order_items":
      return "Place the order";
    case "assign_responsibility":
      return `Make ${groundedName(intent, "them")} responsible for ${String(intent.parameters.dutyName ?? intent.parameters.outcomeKey ?? "this").replace(/[._-]+/g, " ")}${typeof intent.parameters.ownerName === "string" ? `, instead of ${intent.parameters.ownerName}` : ""}`;
    case "record_health_appointment":
      // Recording an appointment books nothing with anyone (2026-11-20); the day and time said stay in it.
      return `Add your ${String(intent.parameters.typeText ?? "health")} appointment${typeof intent.parameters.when === "string" ? ` ${intent.parameters.when}` : ""}${typeof intent.parameters.time === "string" ? ` at ${intent.parameters.time}` : ""}`;
    case "log_health_issue":
      return `Record ${String(intent.parameters.label ?? "this")}`;
    case "resolve_health_issue":
      return `Mark ${String(intent.parameters.label ?? "this")} resolved`;
    case "log_vital":
      return `Note your ${String(intent.parameters.vital ?? "reading")}`;
    case "set_fitness_goal":
      return `Note the goal: ${String(intent.parameters.activity ?? "this")}`;
    default:
      return intent.utterance;
  }
}

function describeChanges(intent: HouseholdIntent): string[] {
  switch (intent.action) {
    case "plan_meal":
      return ["Put the meal on the household's plan", "Copy its recipe's ingredients onto it, where there is a recipe"];
    case "set_reminder":
      return intent.parameters.recordsThing === true
        ? ["Record it where it belongs — the Calendar or Kids & School", "Show you a reminder under Notifications at that time — only you see it"]
        : ["Show you a reminder under Notifications at that time — only you see it"];
    case "stop_reminder":
      return ["End it for you, on every day it would have come"];
    case "remove_from_list":
      return ["Take it off the shopping list — what is at home stays as it is"];
    case "set_stock":
      return ["Change what is recorded at home — the shopping list stays as it is"];
    case "use_stock":
      return ["Take it off what is recorded at home — never below nothing"];
    case "mark_bought":
      return ["Record the purchase", "Add it to what is at home", "Take it off the shopping list, leaving any rest on it"];
    case "complete_school_item":
      return ["Mark it done under Kids & School"];
    case "raise_service_request":
      return ["Log the request under Home & Upkeep — nobody is contacted until you choose who"];
    case "record_absence":
      return [
        "Mark them unavailable for that day",
        "Re-check the outcomes they normally handle",
      ];
    case "assign_responsibility":
      return ["Change who looks after it under Responsibilities"];
    case "adjust_schedule":
      return typeof intent.parameters.schoolItemId === "string"
        ? ["Change its day under Kids & School"]
        : ["Change its time on the family calendar, keeping how long it lasts", "Tell the others who are on it"];
    case "file_with_homesend":
      return ["Read it the way HomeSend reads anything you send", "Keep it in HomeSend until you confirm it — nothing is added before that"];
    case "complete_homesend_item":
      return ["Add your answer to the item in HomeSend", "Ask the next thing it needs, or leave it for you to check"];
    case "check_homesend_entry":
      return ["Correct the entry with your answer, or keep it as read", "Confirm it once it is sure enough, or ask the next question"];
    case "correct_entry":
      return ["Fix the entry in place, with Undo", "Mark it confirmed, since you just checked it"];
    case "fill_homesend_details":
      return ["Ask what each waiting item still needs, one question at a time", "Leave anything you skip waiting in HomeSend"];
    case "make_payment":
      return ["Take the payment", "Mark the bill as paid"];
    case "add_bill":
      return ["Add it under Bills, with its coming months ready to fill in", "Remind whoever pays it before it is due — nothing is paid"];
    case "record_bill_payment":
      return ["Keep this month's payment in the bill's history", "Move the bill on to its next due date — no money moves"];
    case "set_bill_amount":
      return ["Note what that month comes to under Bills"];
    case "order_items":
      return ["Place the order with the merchant", "Update what the household expects to arrive"];
    case "record_health_appointment":
      return ["Book the appointment for you", "Show it under Health & Fitness"];
    case "log_health_issue":
      return ["Record it under Health & Fitness, private to you unless you choose to share it"];
    case "resolve_health_issue":
      return ["Mark it resolved under Health & Fitness"];
    case "set_fitness_goal":
      return ["Set the goal under Health & Fitness, private to you unless you choose to share it"];
    default:
      return [summarize(intent)];
  }
}

/** Whether the household could undo this without involving anyone else. */
function isReversible(intent: HouseholdIntent): boolean {
  return intent.action !== "make_payment" && intent.action !== "order_items";
}

function refusalFor(intent: HouseholdIntent): string {
  switch (intent.action) {
    case "make_payment":
      return "You are not set up to make payments for this household.";
    case "assign_responsibility":
      return "Changing who is responsible is up to an administrator.";
    case "adjust_schedule":
      return "Changing the household's schedule is up to an administrator.";
    case "record_health_appointment":
    case "log_health_issue":
    case "resolve_health_issue":
    case "log_vital":
    case "set_fitness_goal":
      return "Health & Fitness is for the adults in the household.";
    default:
      return "You do not have access to that.";
  }
}

/** The things an add names: one item or several. */
function listItems(intent: HouseholdIntent): string[] {
  if (Array.isArray(intent.parameters.items)) return intent.parameters.items.filter((value): value is string => typeof value === "string");
  return typeof intent.parameters.item === "string" ? [intent.parameters.item] : [];
}

/** "milk", "milk and bananas", "milk, eggs and bread". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function describeTarget(intent: HouseholdIntent): string {
  return intent.target.reference ?? "that";
}

/**
 * True when a proposal must be recorded for later approval rather than
 * answered and forgotten. Consequential work always leaves a trace.
 */
export function needsRecording(intent: HouseholdIntent, proposal: Proposal): boolean {
  if (proposal.kind === "clarify" || proposal.kind === "answer") return false;
  return isConsequential(intent.action) || proposal.kind !== "refused";
}

/** 1 → "1st", 22 → "22nd". */
function ordinal(day: number): string {
  const tens = day % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  return `${day}${suffix}`;
}

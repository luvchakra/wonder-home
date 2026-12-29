/**
 * The user guide, as data.
 *
 * Written here rather than as markup in a page for two reasons. The guide
 * needs to be searchable by the assistant on the help screen, and an answer
 * has to be able to point at the exact section it came from — both of which
 * need structure, not prose in JSX. And keeping it in one place means the
 * guide and the FAQ cannot drift apart, because the FAQ answers *are* links
 * into these sections.
 *
 * Everything here describes what WonderHome actually does today. Where a
 * capability is not built, the guide says so plainly and says what happens
 * instead — the same rule the product's screens follow. A guide that
 * describes the roadmap is a guide that makes people feel the software is
 * broken.
 *
 * **Words live in the catalog** (story 22-004). This module holds the guide's
 * shape — each section's id (its URL anchor), its group and its search
 * keywords — and reads every title, summary, paragraph and FAQ from the
 * help catalogs (`i18n/messages/areas/help/`, read through `help/words.ts`
 * and never through the app's general catalogs, which reach the browser). English
 * is `helpEn`, so it has one source; another language is the same guide read
 * through `helpWords(language)` (`localizedGuide(words)`), with the same ids
 * and anchors. Keywords stay English: they are a search aid, never shown.
 */
import { englishHelp, helpEn, type HelpKey, type HelpWords } from "./words";

export type GuideSection = {
  /** Anchors the URL, so an answer can link to `/help#outcomes`. */
  id: string;
  title: string;
  /** One line under the heading. */
  summary: string;
  /** Paragraphs. Plain text — the page renders them, the search reads them. */
  body: string[];
  /** Extra words people might search with that the body does not contain. */
  keywords: string[];
  group: GuideGroup;
  /**
   * When this section's words last changed (YYYY-MM-DD), shown as "Last
   * updated". Set it in the same change that rewrites the section.
   */
  updated: string;
};

/** The groups, by their English names — which is also how they are identified. */
export const GUIDE_GROUPS = [
  "Getting started",
  "Everyday use",
  "Your household",
  "Privacy and trust",
] as const;
export type GuideGroup = (typeof GUIDE_GROUPS)[number];

/** Reads one of the guide's words: English by default, a person's language through `helpWords(language)`. */
const wordsOf = (t?: HelpWords): HelpWords => t ?? englishHelp;

const GROUP_KEYS: Record<GuideGroup, HelpKey> = {
  "Getting started": "help.group.gettingStarted",
  "Everyday use": "help.group.everydayUse",
  "Your household": "help.group.yourHousehold",
  "Privacy and trust": "help.group.privacyAndTrust",
};

type SectionShape = Pick<GuideSection, "id" | "group" | "keywords" | "updated">;

/** Every section, in reading order. Its words are `help.guide.<id>.*`. */
const SECTIONS: readonly SectionShape[] = [
  {
    id: "what-wonderhome-is",
    group: "Getting started",
    updated: "2026-10-16",
    keywords: ["about", "purpose", "overview", "what is", "intro", "mental load", "hometalk", "homebrain", "homesend"],
  },
  {
    id: "first-week",
    group: "Getting started",
    updated: "2026-10-28",
    keywords: ["setup", "onboarding", "get started", "progress", "checklist", "100%", "wizard", "guided setup"],
  },
  {
    id: "accounts",
    group: "Getting started",
    updated: "2026-12-26",
    keywords: ["sign in", "login", "password", "change password", "current password", "forgot", "reset", "google", "account", "locked out", "log out", "sign out", "about", "version", "release"],
  },
  {
    id: "language",
    group: "Getting started",
    updated: "2026-10-17",
    keywords: ["language", "hindi", "marathi", "arabic", "chinese", "mandarin", "中文", "singapore", "spanish", "french", "german", "translate", "region", "currency", "time zone", "date format", "units"],
  },
  {
    id: "talk-to-wonderhome",
    group: "Everyday use",
    updated: "2026-12-24",
    keywords: ["helpline", "emergency", "suicide", "self-harm", "overdose", "poison", "being hurt", "bullied", "danger", "112", "1098", "14416", "safety", "what is this", "this bill", "this event", "suggestions", "suggested questions", "plan for", "looking ahead", "pick an answer", "choices", "buttons", "tap to answer", "ask me about family", "amaf", "put it back", "redo", "interview", "questions about my family", "approve", "approval", "ask a grown-up", "child request", "helper request", "decline", "after school", "after work", "office hours", "school hours", "place book", "saved places", "ai", "assistant", "chat", "voice", "speak", "microphone", "ask", "command", "hometalk", "remind me", "reminder", "correct", "edit", "search messages", "places", "restaurant", "dinner", "park", "nearby", "map", "homeplaces", "welcome", "getting to know", "vacation", "getaway", "trip", "weekend", "holiday", "look again", "check again", "database", "how many", "guests coming", "should we", "noticed", "likes", "food preferences", "who likes what", "what do you know"],
  },
  {
    id: "voice",
    group: "Everyday use",
    updated: "2026-12-28",
    keywords: ["voice", "speech", "microphone", "hands-free", "live", "listen", "gemini live", "alexa", "speak out loud", "pause", "open a screen", "take me to", "go to", "navigate", "glow", "getting ready", "wait", "connecting", "speak now", "dictate", "transcribe", "words as I speak", "stop listening"],
  },
  {
    id: "home-send",
    group: "Everyday use",
    updated: "2026-12-26",
    keywords: ["ai sharing", "not read", "kept unread", "who can see", "helper", "scam", "suspected scam", "otp", "pin", "fraud", "society notice", "warranty card", "insurance renewal", "new kind", "learned rule", "confirmed three times", "rule paused", "kept as a note", "exam timetable", "timetable", "which class", "class column", "exam days", "circular", "several dates", "can't read it right now", "model unavailable", "read it as soon as i can", "ask me to confirm entries still checking", "evening summary", "wasn't sure of the amount", "no questions", "add this bill", "file health records for others", "amount not given", "date not given", "update the existing bill", "keep as is", "newer copy", "needs you", "default", "nobody answers", "after a day", "household note", "note", "set aside", "not household information", "web page", "advert", "newsletter", "send it again", "not yet confirmed", "check before paying", "daily summary", "remind about entries still checking", "apply a question's default", "moved date", "moved to its new day", "one question", "quick ones", "one an hour", "got it", "paste anywhere", "ctrl+v", "add to contacts", "contact card", "vcard", "share sheet", "learned", "what homesend has learned", "forget", "which child", "household rules", "set for each kind", "bar for each kind", "checked overnight", "unusual amount", "added twice", "who is this for", "remembers", "remove", "delete for good", "delete all set aside", "delete permanently", "swipe to remove", "archive all", "add all anyway", "clear everything", "clear all", "couldn't be read", "needs a word", "added recently", "send something", "identical", "tidy up", "tidy", "no longer applies", "past event", "duplicate", "archive reason", "checking", "looks right", "added directly", "questions waiting", "check question", "clarify", "answer on whatsapp", "unconfirmed", "add selected", "add all", "bulk", "select several", "review one by one", "archived", "archive", "restore", "try again", "retry", "still want", "grouped reminder", "homesend", "upload", "photo", "pdf", "screenshot", "forward", "email", "share", "paperclip", "school notice", "receipt", "whatsapp", "voice note", "link", "undo", "still needed", "missing", "quantity", "fill in", "offer", "shopping list", "top up", "why waiting", "bill", "health document", "approved senders", "allowlist", "allowed sender", "forwarding address", "block sender", "email privacy", "money and health entries", "record as checking", "wait for review", "wait for approval", "new sender", "trust this sender", "usual amount", "filled in", "every child", "pre-trusted", "trusted: in your contacts", "attachment", "not sure it heard", "payment message", "upi message", "bank message", "card message", "payment proof", "confirmed by receipt", "stronger reader"],
  },
  {
    id: "today-and-home",
    group: "Everyday use",
    updated: "2026-11-22",
    keywords: ["dashboard", "home screen", "today", "agenda", "timeline", "needs you", "handled", "plan something", "swipe", "pets", "what's new", "new features", "release notes", "changelog", "version", "update", "weather", "temperature", "rain", "movies", "films", "cinema", "streaming", "ott", "what to watch"],
  },
  {
    id: "calendar",
    group: "Everyday use",
    updated: "2026-11-22",
    keywords: ["reminder", "remind me", "my reminders", "duplicate", "twice", "already on the calendar", "same event", "next event", "next holiday", "upcoming", "calendar", "month", "week", "day", "year", "pinch", "holiday", "public holiday", "birthday", "repeat", "recurring", "private", "just me", "clash", "conflict", "filter", "skip", "where", "place", "address", "google maps", "directions", "appointments", "busy", "deliveries", "service visit", "helper away", "also show", "long weekend", "getaway", "free weekend", "trip", "vacation"],
  },
  {
    id: "chat",
    group: "Everyday use",
    updated: "2026-10-21",
    keywords: ["chat", "familychat", "whole family", "long press", "message options", "message", "messages", "talk", "conversation", "group", "direct message", "dm", "everyone", "attach", "link", "share a bill", "add people", "leave chat", "take back", "edit message", "unread", "family chat", "group chat", "not signed in", "mention", "@", "tag", "#", "hashtag", "trending", "slash", "react", "reaction", "emoji"],
  },
  {
    id: "notifications",
    group: "Everyday use",
    updated: "2026-12-25",
    keywords: ["notification", "needs you", "bell", "alert", "reminder", "quiet hours", "push", "notify", "snooze", "remind me later", "summary", "timing", "email", "what goes where", "channel", "test", "why didn't", "unsubscribe", "stop emails", "delivery", "retry", "digest", "morning summary", "helper", "child", "weather", "order", "notification center", "household notifications", "birthday", "anniversary", "repeating event", "unpaid bill", "every day", "daily reminder", "medicine", "pills", "stop repeating", "stop reminding", "cancel a reminder", "invited", "admin", "everyone", "turn off for everyone", "default timing"],
  },
  {
    id: "bills",
    group: "Everyday use",
    updated: "2026-11-21",
    keywords: ["autopay", "paid by autopay", "auto debit", "standing instruction", "split a bill", "share a bill", "who owes what", "spend by kind", "this year", "filter bills", "search bills", "by payee", "by person", "export csv", "download bills", "spreadsheet", "snooze a bill reminder", "remind me on", "change due date", "quick fix", "recurring bill", "repeats every month", "skip a month", "end a recurring bill", "usual amount", "estimate", "full record", "bill history", "attach a photo", "attach a pdf", "receipt", "who changed", "part payment", "paid in part", "how it was paid", "upi", "card", "cash", "bank transfer", "overdue bills", "days overdue", "due this week", "total due", "mark paid", "mark as paid", "mark as unpaid", "paid elsewhere", "mark selected as paid", "who paid", "remove a bill", "delete a bill", "tidy up", "duplicate bill", "entered twice", "bill", "payment", "money", "finance", "due", "overdue", "budget", "anomaly", "pay", "transaction", "currency", "payee", "electricity", "rent", "emi", "earlier bills", "past bills", "coming up", "pay ahead", "next month", "paid"],
  },
  {
    id: "school",
    group: "Everyday use",
    updated: "2026-12-25",
    keywords: ["trivia", "quiz", "did you know", "fun facts", "trivia topics", "read it to me", "too hard", "too easy", "goals", "goal", "stars", "streak", "badges", "reward", "level", "fun", "child home", "game", "school", "homework", "exam", "child", "study", "deadline", "portal", "teacher", "screenshot", "notice", "class teacher", "subject teacher", "activity", "class", "music", "piano", "karate", "competition", "medal", "award", "timetable", "time table", "period", "exam", "exams", "unit test", "mid-term", "finals", "syllabus", "study material", "cat", "companion", "pet", "cat name", "earn stars", "ways to earn stars", "score", "scores", "goal from class", "goal from homework", "start from", "rewards earned", "show me"],
  },
  {
    id: "meals-and-shopping",
    group: "Everyday use",
    updated: "2026-12-26",
    keywords: ["servings", "shortfall", "ingredients", "amount", "quantity", "meal", "recipe", "grocery", "shopping", "list", "to buy", "in stock", "pantry", "food", "allergy", "use by", "bought", "nutrients", "receipt", "suggest", "preferences", "catalog", "search", "sort", "sort by", "order", "recently updated", "brand", "picture", "nutrition", "change meal", "remove meal", "ingredients", "no recipe", "plan a meal", "save as recipe", "new recipe", "ingredient search", "calories per serving", "work out nutrients", "ideas", "what to cook", "suggest dishes", "from what is at home", "recipe ideas", "indian recipes", "diet", "vegetarian", "vegan", "jain", "eggetarian", "non-veg", "calories", "protein", "filter recipes", "recipe catalog", "save my version", "plan this", "edit recipe", "remove recipe", "steps", "week", "weekly plan", "meal plan", "repeat last week", "veg", "non-veg", "week template", "template", "weekly menu", "choose again", "options", "rotate", "like", "dislike", "thumbs up", "not for me", "liked by", "instamart", "swiggy", "order groceries", "cart", "delivery", "place order", "cash on delivery", "upi", "swiggy app", "rounding", "tip", "delivery address", "recipe picture", "photo", "remove recipe", "cross"],
  },
  {
    id: "health",
    group: "Everyday use",
    updated: "2026-12-26",
    keywords: ["health", "file health records for others", "who may file", "filed for someone else", "fitness", "vitals", "weight", "blood pressure", "checkup", "appointment", "prescription", "medical record", "routine", "private", "who can see", "people I choose", "share", "sharing", "report", "lab report", "attach report", "read the report", "test results", "reference range", "suggested next steps", "follow-up", "recheck"],
  },
  {
    id: "home-upkeep",
    group: "Everyday use",
    updated: "2026-10-28",
    keywords: ["maintenance", "appliance", "repair", "service", "laundry", "pets", "weather", "upkeep", "device", "things", "requests", "warranty", "amc", "retire", "record a service", "serviced", "technician", "cancel request", "coming up"],
  },
  {
    id: "feedback",
    group: "Everyday use",
    updated: "2026-12-29",
    keywords: ["feedback", "send feedback", "idea", "suggestion", "feature request", "report a problem", "bug", "issue", "complaint", "complain", "comment", "contact", "team", "reply", "planned"],
  },
  {
    id: "household-and-roles",
    group: "Your household",
    updated: "2026-10-28",
    keywords: ["invite", "member", "role", "permission", "head of family", "administrator", "admin", "child", "helper", "guardian", "remove member", "activity", "audit", "history", "who changed", "relationships", "related", "father", "mother", "wife", "husband", "family tree"],
  },
  {
    id: "family",
    group: "Your household",
    updated: "2026-11-20",
    keywords: ["invite", "sign in", "email", "phone", "phone number", "sms", "code", "login", "share link", "family", "pets", "profile", "photo", "family calls me", "event", "birthday", "protected time", "gift", "calendar", "contact", "contact details", "call", "tap to call"],
  },
  {
    id: "househelp",
    group: "Your household",
    updated: "2026-12-26",
    keywords: ["househelper", "helper", "maid", "cook", "driver", "schedule", "leave", "absence", "away", "cover", "backup"],
  },
  {
    id: "outcomes",
    group: "Your household",
    updated: "2026-12-25",
    keywords: ["outcome", "responsibility", "playbook", "routine", "policy", "owner", "who does what", "backup", "workload", "share the load", "fair", "balance"],
  },
  {
    id: "plan",
    group: "Your household",
    updated: "2026-12-27",
    keywords: ["plan", "subscription", "pro", "max", "free", "price", "upgrade", "downgrade", "billing", "invoice", "trial", "razorpay", "upi", "receipt", "renewal", "cancel", "payment failed"],
  },
  {
    id: "ai-autonomy",
    group: "Privacy and trust",
    updated: "2026-11-14",
    keywords: ["autonomy", "permission", "approve", "execute", "automation", "control", "ai settings"],
  },
  {
    id: "certification",
    group: "Privacy and trust",
    updated: "2026-10-19",
    keywords: ["belief review", "certification", "understanding", "belief", "correct", "source", "confidence", "wrong", "why", "homebrain", "explain", "while you slept", "tidy", "merged", "resting", "bring back", "connections", "memory"],
  },
  {
    id: "privacy",
    group: "Privacy and trust",
    updated: "2026-12-27",
    keywords: ["privacy", "data", "security", "training", "delete", "export", "download", "gdpr", "consent", "retention", "cleanup", "old data", "delete old", "whatsapp messages", "keep everything", "reset home", "danger zone", "download full data", "start over", "wipe", "remove all members", "zip", "health password", "encrypted", "aes-256", "7-zip", "download my data", "my copy"],
  },
  {
    id: "ai-key",
    group: "Privacy and trust",
    updated: "2026-11-21",
    keywords: ["api key", "byok", "anthropic", "openai", "gemini", "model", "billing", "own key", "add on its own", "how sure", "money and health entries", "record as checking", "wait for review", "wait for approval", "new sender", "trust this sender", "bills", "receipts", "health documents"],
  },
  {
    id: "connections",
    group: "Privacy and trust",
    updated: "2026-11-20",
    keywords: ["integration", "connect", "calendar", "email", "provider", "sync", "google", "portal", "whatsapp", "alexa", "smart home", "devices", "weather", "app", "apps", "api", "partner", "developer", "developer access", "key", "voice note", "question", "buttons", "subscribe", "ics", "webcal", "subscribed calendars", "subscription", "calendar feed", "outlook", "apple calendar", "holidays"],
  },
];

/** A section's paragraph keys, `body.1` onwards, counted from the English source. */
function paragraphKeys(id: string): HelpKey[] {
  const keys: HelpKey[] = [];
  for (let n = 1; `help.guide.${id}.body.${n}` in helpEn; n += 1) {
    keys.push(`help.guide.${id}.body.${n}` as HelpKey);
  }
  return keys;
}

/** The whole guide in one person's language — the same ids, anchors and keywords as English. */
export function localizedGuide(t?: HelpWords): GuideSection[] {
  const words = wordsOf(t);
  return SECTIONS.map(({ id, group, keywords, updated }) => ({
    id,
    title: words(`help.guide.${id}.title` as HelpKey),
    summary: words(`help.guide.${id}.summary` as HelpKey),
    body: paragraphKeys(id).map((key) => words(key)),
    keywords,
    group,
    updated,
  }));
}

/** The guide in English. */
export const GUIDE: GuideSection[] = localizedGuide();

export type FaqEntry = {
  /** Stable name for the entry; its words are `help.faq.<id>.q` and `.a`. */
  id: string;
  question: string;
  answer: string;
  /** The guide section that covers it in full. */
  section: string;
};

const FAQ_SHAPE: readonly Pick<FaqEntry, "id" | "section">[] = [
  { id: "quiet-home", section: "what-wonderhome-is" },
  { id: "tick-off", section: "outcomes" },
  { id: "spend-money", section: "bills" },
  { id: "children-bills", section: "household-and-roles" },
  { id: "training", section: "privacy" },
  { id: "download-delete", section: "privacy" },
  { id: "forgot-password", section: "accounts" },
  { id: "send-notice", section: "home-send" },
  { id: "homesend-waiting", section: "home-send" },
  { id: "homesend-questions", section: "home-send" },
  { id: "homesend-clear", section: "home-send" },
  { id: "homesend-remove", section: "home-send" },
  { id: "homesend-learned", section: "home-send" },
  { id: "homesend-filled", section: "home-send" },
  { id: "other-language", section: "language" },
  { id: "reminder-timing", section: "notifications" },
  { id: "health-visibility", section: "health" },
  { id: "google-calendar", section: "connections" },
  { id: "calendar-private", section: "calendar" },
  { id: "own-ai-account", section: "ai-key" },
  { id: "prepared-not-done", section: "talk-to-wonderhome" },
  { id: "wrong-name", section: "talk-to-wonderhome" },
  { id: "pay-for-plan", section: "plan" },
  { id: "full-setup", section: "first-week" },
  { id: "budget", section: "bills" },
  { id: "other-apps", section: "connections" },
  { id: "activity-trail", section: "household-and-roles" },
  { id: "send-feedback", section: "feedback" },
];

/** The questions people ask first, in one person's language. */
export function localizedFaq(t?: HelpWords): FaqEntry[] {
  const words = wordsOf(t);
  return FAQ_SHAPE.map(({ id, section }) => ({
    id,
    question: words(`help.faq.${id}.q` as HelpKey),
    answer: words(`help.faq.${id}.a` as HelpKey),
    section,
  }));
}

/** The questions in English. */
export const FAQ: FaqEntry[] = localizedFaq();

/** A group's heading in one person's language. */
export function groupTitle(group: GuideGroup, t?: HelpWords): string {
  return wordsOf(t)(GROUP_KEYS[group]);
}

/**
 * Every section grouped for rendering, in the order the groups are declared.
 * `group` identifies it; `title` is what a person reads.
 */
export function guideByGroup(
  t?: HelpWords,
): { group: GuideGroup; title: string; sections: GuideSection[] }[] {
  const guide = localizedGuide(t);
  return GUIDE_GROUPS.map((group) => ({
    group,
    title: groupTitle(group, t),
    sections: guide.filter((section) => section.group === group),
  })).filter((entry) => entry.sections.length > 0);
}

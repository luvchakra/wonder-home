/**
 * What kind of place a visitor came from (HOME-99). The same grouping in all
 * the WonderApps apps, so their totals can sit side by side.
 *
 * Pure and safe in the browser: the visitor's own tab works the answer out on
 * its first page, and the server checks every value again before saving it
 * (`member-source-record.ts`). A full address, search words or an advertising
 * id is never kept.
 */

export const MEMBER_SOURCES = [
  "google",
  "search",
  "ai",
  "youtube",
  "instagram",
  "facebook",
  "linkedin",
  "whatsapp",
  "x",
  "reddit",
  "email",
  "wonderapps",
  "share",
  "other",
  "direct",
] as const;
export type MemberSourceCode = (typeof MEMBER_SOURCES)[number];

export type MemberSource = { source: MemberSourceCode; medium: string; campaign: string; landing: string };

/** The public pages a visit can start on; any other is "other". An id or token in the address is never kept. */
export const LANDING_PAGES = ["/", "/sign-up", "/sign-in", "/legal", "/careers", "/careers/job", "/e", "/invite"] as const;

/** A tag is kept only when it is lower case letters, digits and dashes, 40 at most: so never an email address. */
const TAG = /^[a-z0-9-]{1,40}$/;

/** Checked in this order; the app's own address is ruled out first. */
const SITES: readonly [RegExp, MemberSourceCode][] = [
  [/(^|\.)(chatgpt|openai|claude|perplexity|copilot\.microsoft|gemini\.google)\./, "ai"],
  [/^mail\.|android\.gm$|(^|\.)outlook\./, "email"],
  [/(^|\.)google\.|googlequicksearchbox/, "google"],
  [/(^|\.)(bing|duckduckgo|yahoo|ecosia|yandex|baidu)\.|^search\.brave\./, "search"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(facebook\.com|fb\.com)$/, "facebook"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "linkedin"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "x"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)wonderapps\.biz$/, "wonderapps"],
];

/** Pages a person passes through while signing in or paying: they say nothing about where the visit began. */
const PASSED_THROUGH = /^accounts\.google\.|(^|\.)supabase\.co$|(^|\.)razorpay\.com$/;

/** A tag as it may be kept, or "" when it doesn't fit the rules. */
export function cleanTag(value: unknown): string {
  return typeof value === "string" && TAG.test(value) ? value : "";
}

function taggedSource(tag: string): MemberSourceCode {
  // Instagram and Facebook add their own short tags to links opened from them.
  if (tag === "ig") return "instagram";
  if (tag === "fb") return "facebook";
  // "direct" means nothing to go by, which a tagged link is not.
  return tag !== "direct" && (MEMBER_SOURCES as readonly string[]).includes(tag) ? (tag as MemberSourceCode) : "other";
}

function referrerSource(referrer: string, ownHost: string): MemberSourceCode {
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "direct";
  }
  if (!host || host === ownHost.toLowerCase() || PASSED_THROUGH.test(host)) return "direct";
  return SITES.find(([site]) => site.test(host))?.[1] ?? "other";
}

/** The landing page's name on our own list, or null for a page that isn't public. */
export function publicPage(pathname: string): (typeof LANDING_PAGES)[number] | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path.startsWith("/e/")) return "/e";
  if (path.startsWith("/invite/")) return "/invite";
  if (path !== "/careers/status" && path.startsWith("/careers/")) return "/careers/job";
  return LANDING_PAGES.find((page) => page === path) ?? null;
}

/** Where this visit came from, worked out from its first page's address and referrer. */
export function sourceOfVisit(address: string, referrer: string): MemberSource {
  const url = new URL(address);
  const tag = cleanTag(url.searchParams.get("utm_source"));
  // An invitation opened signed out arrives at sign-in carrying the way back to it.
  const invited = url.searchParams.get("next")?.startsWith("/invite/") ?? false;
  // The tag Instagram puts on the link in a profile.
  const bio = url.searchParams.get("utm_content") === "link_in_bio";
  const source = tag ? taggedSource(tag) : referrerSource(referrer, url.hostname);
  // Links between our own sites carry no tags: only the front site's are adverts.
  const ours = !tag && source === "wonderapps";
  const front = ours && /^(www\.)?wonderapps\.biz$/.test(new URL(referrer).hostname.toLowerCase());
  return {
    source,
    medium: ours ? (front ? "ad" : "") : bio ? "profile" : cleanTag(url.searchParams.get("utm_medium")),
    campaign: ours ? "" : bio ? "bio" : cleanTag(url.searchParams.get("utm_campaign")),
    landing: invited ? "/invite" : (publicPage(url.pathname) ?? "other"),
  };
}

/** What a browser sent, checked value by value; null when it isn't a source at all. */
export function parseMemberSource(value: unknown): MemberSource | null {
  let raw: unknown = value;
  if (typeof value === "string") {
    if (!value || value.length > 400) return null;
    try {
      raw = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { source, medium, campaign, landing } = raw as Record<string, unknown>;
  const known = MEMBER_SOURCES.find((code) => code === source);
  if (!known) return null;
  return {
    source: known,
    medium: cleanTag(medium),
    campaign: cleanTag(campaign),
    landing: LANDING_PAGES.find((page) => page === landing) ?? "other",
  };
}

/** The tags on a link a member sends from inside the app. Only what was shared, never who shared it. */
export function sharedLink(url: string, what: "event" | "job"): string {
  return `${url}${url.includes("?") ? "&" : "?"}utm_source=share&utm_medium=member&utm_campaign=${what}`;
}

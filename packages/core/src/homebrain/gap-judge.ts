import { fillFromHistory, type FillInput, type HistoryFill } from "./history-fill";
import type { Judge } from "./judge";
import { payeesOnRecord, resolveGaps, whyFilled } from "./memory-resolve";

/**
 * Filling a blank from the household's own records, with its model first
 * (plan "AI for every decision", phase 2, S6 and S15). The rules gather what
 * could fill the gap (the payees on the household's bills, its saved places)
 * and what they would pick, with what the family taught; the model picks one
 * or "none"; `fillFromHistory` then writes it with its "Why?".
 *
 * What stays: a pick is only ever a name already on record; a payee picked
 * this way is always recorded Checking; a filled value never changes a
 * record on file; nothing here fills who a health document is for. With no
 * model, a refusal or an unsure answer, the rules decide as before.
 */

/** How many names on record the model is shown. */
const SHOWN = 12;

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

type Judged = NonNullable<FillInput["judged"]>;

function payeeGap(input: FillInput) {
  const kind = input.kind;
  const read = input.extracted;
  if ((kind !== "bill" && kind !== "receipt") || !read) return null;
  if (str(kind === "bill" ? read.payee : read.merchant)) return null;
  const payees = [...payeesOnRecord(input.items).values()].slice(0, SHOWN);
  return payees.length > 0 ? { kind, read, payees } : null;
}

function placeGap(input: FillInput) {
  const kind = input.kind;
  const phrase = str(input.extracted?.location);
  if ((kind !== "event" && kind !== "school_item" && kind !== "activity_item") || !phrase) return null;
  const places = input.items.filter((item) => item.entityType === "place" && (str(item.attributes.status) ?? "saved") === "saved" && str(item.attributes.title)).slice(0, SHOWN);
  // Written exactly as a saved place's name: nothing to decide.
  if (places.length === 0 || places.some((place) => str(place.attributes.title)!.toLowerCase() === phrase.toLowerCase())) return null;
  return { kind, phrase, places };
}

/** Whether the model has a gap to decide here, so a caller looks up the household's model only then. */
export function hasJudgedGap(input: FillInput): boolean {
  return payeeGap(input) !== null || placeGap(input) !== null;
}

async function judgePayee(input: FillInput, judge: Judge): Promise<string | null | undefined> {
  const gap = payeeGap(input);
  if (!gap) return undefined;
  const { kind, read, payees } = gap;
  const memory = { items: input.items, rules: input.rules };
  const suggested = resolveGaps({ kind, fields: ["payee"], sender: input.sender ?? null, text: input.text ?? null, history: input.history ?? null }, memory).filled.find((entry) => entry.field === "payee");
  const pick = await judge
    .pick({
      decision: "homesend.fill_payee",
      ask: `This ${kind} did not say who it is from. Which payee on the family's records is it from? Judge by its words and who sent it. Answer none unless the data shows it.`,
      subject: JSON.stringify({ title: read.title ?? null, sender: input.sender ?? null, words: (input.text ?? "").slice(0, 1_500) }),
      candidates: payees.map((payee, index) => ({ label: `C${index + 1}`, facts: JSON.stringify({ payee: payee.name, onBill: str(payee.item.attributes.title) }) })),
      allowNone: true,
      examples: suggested ? `The records point to ${suggested.value.text}: ${whyFilled(suggested)}` : undefined,
    })
    .catch(() => null);
  if (!pick) return undefined;
  if (pick.pick === "none") return null;
  return payees[Number(pick.pick.slice(1)) - 1]?.name;
}

async function judgePlace(input: FillInput, judge: Judge): Promise<string | null | undefined> {
  const gap = placeGap(input);
  if (!gap) return undefined;
  const { kind, phrase, places } = gap;
  const suggested = resolveGaps({ kind, fields: ["place"], phrase, text: input.text ?? null }, { items: input.items, rules: input.rules }).filled.find((entry) => entry.field === "place");
  const pick = await judge
    .pick({
      decision: "homesend.fill_place",
      ask: "Where something happens was written in the family's own words. Is it one of the places the family saved? Answer none if it is somewhere else.",
      subject: JSON.stringify({ written: phrase, title: input.extracted?.title ?? null }),
      candidates: places.map((place, index) => ({ label: `C${index + 1}`, facts: JSON.stringify({ place: str(place.attributes.title), address: str(place.attributes.address) }) })),
      allowNone: true,
      examples: suggested ? `The records point to ${suggested.value.text}: ${whyFilled(suggested)}` : undefined,
    })
    .catch(() => null);
  if (!pick) return undefined;
  if (pick.pick === "none") return null;
  return str(places[Number(pick.pick.slice(1)) - 1]?.attributes.title) ?? undefined;
}

/** What the model decided for each gap it was asked about; an absent key is left to the rules. */
export async function judgeGaps(input: FillInput, judge: Judge | null): Promise<Judged> {
  if (!judge) return {};
  const [payee, place] = await Promise.all([judgePayee(input, judge), judgePlace(input, judge)]);
  return { ...(payee !== undefined ? { payee } : {}), ...(place !== undefined ? { place } : {}) };
}

/** `fillFromHistory`, with the household's model deciding the gaps it can first. */
export async function fillWithJudge(input: FillInput, judgeFor: () => Promise<Judge | null>): Promise<HistoryFill> {
  if (!hasJudgedGap(input)) return fillFromHistory(input);
  return fillFromHistory({ ...input, judged: await judgeGaps(input, await judgeFor().catch(() => null)) });
}

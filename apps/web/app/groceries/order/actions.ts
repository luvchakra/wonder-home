"use server";

import { reportError } from "@wonderhome/core/observability/error-reporter";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { ApiError } from "@wonderhome/core/api/errors";
import { explainBill, InstamartRefusal, McpError, type ExplainedBill, type InstamartCart, type InstamartVariant } from "@wonderhome/core/commerce/instamart/client";
import { suggest } from "@wonderhome/core/commerce/instamart/match";
import {
  cartFingerprint,
  disconnectInstamart,
  instamartFor,
  InstamartUnavailable,
  placeInstamartOrder,
  refreshInstamartOrders,
  rememberInstamartAddress,
  type Actor,
} from "@wonderhome/core/commerce/instamart/service";
import { listGroceries, markBought } from "@wonderhome/core/commerce/inventory";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { createClient } from "@wonderhome/core/db/server";
import { isOverLimit, loadSpendingLimit, type SpendingLimit } from "@wonderhome/core/household/spending-limit";
import { requireMembership } from "@wonderhome/core/identity/households";
import type { MemberType } from "@wonderhome/core/identity/schemas";
import { hitRateLimit } from "@wonderhome/core/security/rate-limit";
import { dateTimeFormat } from "@wonderhome/core/lib/intl";
import { localMoment } from "@wonderhome/core/notifications/timing";

/**
 * Ordering the shopping list on Swiggy Instamart (story 25-032).
 *
 * The browser only ever names choices — an address id Swiggy gave it, which
 * product and how many packs for which list line, the payment, and the
 * fingerprint of the cart it reviewed. Who is acting comes from the verified
 * membership; the list is read again here through the person's own session;
 * and Swiggy's cart is read again before anything is placed.
 */

/** A closed reason a screen turns into words; never Swiggy's prose except where Swiggy asks for it to be shown. */
export type Problem = "off" | "not_adult" | "not_connected" | "reconnect" | "busy" | "unreachable" | "nothing" | "invalid" | "partly";

async function actorFor(householdId: string): Promise<{ actor: Actor; supabase: Awaited<ReturnType<typeof createClient>>; timeZone: string }> {
  const supabase = await createClient();
  const membership = await requireMembership(supabase, householdId);
  return { supabase, timeZone: membership.household.timezone, actor: { householdId, memberId: membership.memberId, memberType: membership.memberType } };
}

function problemOf(thrown: unknown): Problem {
  if (thrown instanceof InstamartUnavailable) return thrown.reason;
  // Swiggy asking us to slow down is "try again in a minute", not "unreachable".
  if (thrown instanceof McpError && thrown.code === "rate_limited") return "busy";
  return "unreachable";
}

// --- Connecting -----------------------------------------------------------------

export async function disconnectInstamartAction(formData: FormData): Promise<void> {
  const householdId = z.uuid().safeParse(formData.get("householdId"));
  if (!householdId.success) redirect("/groceries/order?problem=invalid");
  try {
    const { actor } = await actorFor(householdId.data);
    await disconnectInstamart(createAdminClient(), actor);
  } catch (thrown) {
    redirect(`/groceries/order?problem=${problemOf(thrown)}`);
  }
  revalidatePath("/groceries/order");
  revalidatePath("/settings");
  redirect("/groceries/order?done=disconnected");
}

// --- Matching the list to products ------------------------------------------------

export type ProductOption = Pick<InstamartVariant, "spinId" | "skuId" | "name" | "brand" | "pack" | "price" | "mrp" | "inStock" | "imageUrl" | "maxQuantity">;

export type MatchedLine = {
  entryId: string;
  itemId: string;
  name: string;
  quantity: number;
  unit: string;
  options: ProductOption[];
  pick: { spinId: string; packs: number } | null;
  /** Instamart could not be searched for this line just now (not the same as "not found"). */
  failed?: boolean;
};

export type MatchResult = { lines: MatchedLine[] } | { problem: Problem };

const MAX_LINES = 25;

export async function matchListAction(input: { householdId: string; addressId: string }): Promise<MatchResult> {
  const parsed = z.object({ householdId: z.uuid(), addressId: z.string().min(1).max(200) }).safeParse(input);
  if (!parsed.success) return { problem: "invalid" };
  try {
    const { actor, supabase } = await actorFor(parsed.data.householdId);
    const admin = createAdminClient();
    if (!(await hitRateLimit(admin, "instamart.match", actor.memberId))) return { problem: "busy" };
    const [shop, items] = await Promise.all([instamartFor(admin, actor), listGroceries(supabase, actor.householdId)]);
    const toBuy = items.filter((item) => item.toBuy).slice(0, MAX_LINES);
    if (toBuy.length === 0) return { problem: "nothing" };
    // The address this member picked is where their next order starts too.
    await rememberInstamartAddress(admin, actor, parsed.data.addressId);
    // A few searches at a time: a person's list, not a burst against Swiggy.
    const lines: MatchedLine[] = [];
    for (let start = 0; start < toBuy.length; start += 4) {
      const batch = await Promise.all(
        toBuy.slice(start, start + 4).map(async (item) => {
          const line = { entryId: item.toBuy!.entryId, itemId: item.id, name: item.name, quantity: item.toBuy!.quantity, unit: item.toBuy!.unit };
          // One line Swiggy could not search leaves that line empty, not the whole list;
          // a sign-in that has run out still stops everything (connect again).
          let failed = false;
          const results = await shop.search(item.name, parsed.data.addressId).catch((thrown) => {
            if (thrown instanceof InstamartUnavailable) throw thrown;
            if (!(thrown instanceof InstamartRefusal)) failed = true;
            return [];
          });
          const pick = suggest(line, results);
          // The suggested product is always among the choices shown, first, so a pick is never dropped silently.
          const inStock = results.filter((option) => option.inStock && option.spinId !== pick?.variant.spinId);
          const options = [...(pick ? [pick.variant] : []), ...inStock].slice(0, 8);
          return { ...line, options, pick: pick ? { spinId: pick.variant.spinId, packs: pick.packs } : null, ...(failed ? { failed } : {}) };
        }),
      );
      lines.push(...batch);
    }
    return { lines };
  } catch (thrown) {
    return { problem: problemOf(thrown) };
  }
}

// --- Reviewing and placing ---------------------------------------------------------

/** The household's spending limit at this hour of its own clock. Instamart takes rupees only. */
function limitNow(supabase: Awaited<ReturnType<typeof createClient>>, actor: Actor, timeZone: string): Promise<SpendingLimit | null> {
  return loadSpendingLimit(supabase, actor.householdId, { hour: localMoment(new Date(), timeZone).hour, memberType: actor.memberType as MemberType, currency: "INR" });
}

function overBy(limit: SpendingLimit | null, cart: Pick<InstamartCart, "total">): number | null {
  return limit && isOverLimit(limit, cart.total === null ? null : Math.round(cart.total * 100)) ? limit.limitMinor : null;
}

const picksSchema = z
  .array(z.object({ entryId: z.uuid(), spinId: z.string().min(1).max(120), skuId: z.string().min(1).max(120), packs: z.number().int().min(1).max(20) }))
  .min(1)
  .max(MAX_LINES);

export type CartView = Omit<InstamartCart, "codId"> & { fingerprint: string; explained: ExplainedBill; overLimitMinor: number | null };

export type ReviewResult = { cart: CartView } | { problem: Problem } | { refused: string };

export async function reviewCartAction(input: { householdId: string; addressId: string; picks: z.input<typeof picksSchema> }): Promise<ReviewResult> {
  const parsed = z.object({ householdId: z.uuid(), addressId: z.string().min(1).max(200), picks: picksSchema }).safeParse(input);
  if (!parsed.success) return { problem: "invalid" };
  try {
    const { actor, supabase, timeZone } = await actorFor(parsed.data.householdId);
    const admin = createAdminClient();
    if (!(await hitRateLimit(admin, "instamart.cart", actor.memberId))) return { problem: "busy" };
    // Only lines that are this household's and still to buy go into the cart.
    const [groceries, limit] = await Promise.all([listGroceries(supabase, actor.householdId), limitNow(supabase, actor, timeZone)]);
    const open = new Set(groceries.flatMap((item) => (item.toBuy ? [item.toBuy.entryId] : [])));
    const picks = parsed.data.picks.filter((pick) => open.has(pick.entryId));
    if (picks.length === 0) return { problem: "nothing" };
    const shop = await instamartFor(admin, actor);
    const cart = await shop.setCart(
      parsed.data.addressId,
      picks.map((pick) => ({ spinId: pick.spinId, skuId: pick.skuId, quantity: pick.packs })),
    );
    // Swiggy's cash id stays on the server: checkout reads it again itself.
    const { codId, ...shown } = cart;
    void codId;
    return { cart: { ...shown, fingerprint: cartFingerprint(cart), explained: explainBill(cart), overLimitMinor: overBy(limit, cart) } };
  } catch (thrown) {
    if (thrown instanceof InstamartRefusal) return { refused: thrown.swiggyMessage };
    return { problem: problemOf(thrown) };
  }
}

export type PlaceResult =
  | { placed: { message: string | null; partial: boolean } }
  | { changed: true }
  | { overLimitMinor: number }
  | { unknown: true }
  | { refused: string }
  | { problem: Problem };

export async function placeOrderAction(input: {
  householdId: string;
  addressId: string;
  payment: "COD" | "SwiggyPay";
  reviewed: string;
  picks: z.input<typeof picksSchema>;
  /** The limit the person was shown and OKed going over; absent when none was. */
  overLimitOk?: number;
}): Promise<PlaceResult> {
  const parsed = z
    .object({ householdId: z.uuid(), addressId: z.string().min(1).max(200), payment: z.enum(["COD", "SwiggyPay"]), reviewed: z.string().regex(/^[0-9a-f]{32}$/), picks: picksSchema, overLimitOk: z.number().int().min(0).optional() })
    .safeParse(input);
  if (!parsed.success) return { problem: "invalid" };
  try {
    const { actor, supabase, timeZone } = await actorFor(parsed.data.householdId);
    const admin = createAdminClient();
    if (!(await hitRateLimit(admin, "instamart.cart", actor.memberId))) return { problem: "busy" };
    // Read again here, so an order above the household's limit is never placed on the browser's word.
    const [groceries, limit] = await Promise.all([listGroceries(supabase, actor.householdId), limitNow(supabase, actor, timeZone)]);
    const list = new Map(groceries.flatMap((item) => (item.toBuy ? [[item.toBuy.entryId, { itemId: item.id, ...item.toBuy }] as const] : [])));
    const sources = parsed.data.picks.flatMap((pick) => {
      const entry = list.get(pick.entryId);
      return entry ? [{ spinId: pick.spinId, entryId: pick.entryId, itemId: entry.itemId, listQuantity: entry.quantity, listUnit: entry.unit }] : [];
    });
    const result = await placeInstamartOrder(admin, actor, { addressId: parsed.data.addressId, payment: parsed.data.payment, reviewed: parsed.data.reviewed, sources, limit: limit && parsed.data.overLimitOk === limit.limitMinor ? null : limit });
    revalidatePath("/groceries/order");
    switch (result.kind) {
      case "placed":
        return { placed: { message: result.message, partial: result.partial } };
      case "replayed":
        return { placed: { message: null, partial: false } };
      case "changed":
        return { changed: true };
      case "over_limit":
        return { overLimitMinor: result.limitMinor };
      case "refused":
        return { refused: result.swiggyMessage };
      case "unknown":
        return { unknown: true };
    }
  } catch (thrown) {
    if (thrown instanceof InstamartRefusal) return { refused: thrown.swiggyMessage };
    return { problem: problemOf(thrown) };
  }
}

// --- Following and stocking ----------------------------------------------------------

export async function refreshOrdersAction(formData: FormData): Promise<void> {
  const householdId = z.uuid().safeParse(formData.get("householdId"));
  if (!householdId.success) redirect("/groceries/order?problem=invalid");
  try {
    const { actor } = await actorFor(householdId.data);
    await refreshInstamartOrders(createAdminClient(), actor);
  } catch (thrown) {
    redirect(`/groceries/order?problem=${problemOf(thrown)}`);
  }
  revalidatePath("/groceries/order");
  redirect("/groceries/order");
}

/**
 * The delivery arrived: each line goes into what is at home and comes off the
 * list, through the same "Mark as bought" service Groceries uses — once, by
 * the order line's own key — and the order remembers it was stocked.
 */
export async function stockOrderAction(formData: FormData): Promise<void> {
  const parsed = z.object({ householdId: z.uuid(), orderId: z.uuid() }).safeParse({ householdId: formData.get("householdId"), orderId: formData.get("orderId") });
  if (!parsed.success) redirect("/groceries/order?problem=invalid");
  let stocked = 0;
  try {
    const { actor, supabase, timeZone } = await actorFor(parsed.data.householdId);
    if (actor.memberType !== "adult") redirect("/groceries/order?problem=not_adult");
    const { data: order } = await supabase.from("orders").select("id, status, stocked_at, provider").eq("id", parsed.data.orderId).eq("household_id", actor.householdId).maybeSingle();
    const row = order as { id: string; status: string; stocked_at: string | null; provider: string } | null;
    if (!row || row.stocked_at || !["placed", "confirmed", "shipped", "delivered"].includes(row.status)) redirect("/groceries/order");
    const { data: items, error: itemsError } = await supabase.from("order_items").select("id, consumable_id, list_entry_id, list_quantity, list_unit").eq("order_id", row.id).limit(50);
    if (itemsError) throw new Error(`reading the order failed: ${itemsError.code ?? "unknown"}`);
    let failed = 0;
    const today = dateTimeFormat("en-CA", { timeZone }).format(new Date());
    for (const item of (items ?? []) as { id: string; consumable_id: string | null; list_entry_id: string | null; list_quantity: number | null; list_unit: string | null }[]) {
      if (!item.consumable_id || !item.list_entry_id || !item.list_quantity || !item.list_unit) continue;
      try {
        await markBought(supabase, {
          householdId: actor.householdId,
          entryId: item.list_entry_id,
          itemId: item.consumable_id,
          amount: { quantity: Number(item.list_quantity), unit: item.list_unit },
          purchasedOn: today,
          idempotencyKey: `instamart:${row.id}:${item.id}`,
          merchant: row.provider,
        });
        stocked += 1;
      } catch (thrown) {
        // A line already bought another way, or an item no longer kept, stays as it is. Anything else has not been put away.
        if (thrown instanceof ApiError && thrown.code !== "forbidden") continue;
        failed += 1;
        reportError({ message: "An order line was not put away", cause: thrown });
      }
    }
    // Left open to press again, which only does what is missing: each line has its own key (HOME-75).
    if (failed > 0) {
      revalidatePath("/groceries");
      redirect("/groceries/order?problem=partly");
    }
    const { error: markError } = await createAdminClient().from("orders").update({ stocked_at: new Date().toISOString() }).eq("id", row.id).is("stocked_at", null);
    if (markError) reportError({ message: "A stocked order was not marked", context: { code: markError.code ?? "unknown" } });
  } catch (thrown) {
    if (thrown && typeof thrown === "object" && "digest" in thrown) throw thrown;
    redirect(`/groceries/order?problem=${problemOf(thrown)}`);
  }
  revalidatePath("/groceries");
  revalidatePath("/groceries/order");
  redirect(`/groceries/order?done=stocked&count=${stocked}`);
}

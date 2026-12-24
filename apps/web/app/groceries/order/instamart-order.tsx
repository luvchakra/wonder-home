"use client";

import { ExternalLink, Minus, Plus, ShoppingBasket } from "lucide-react";
import { useMemo, useState, useTransition } from "react";

import { SWIGGY_INSTAMART_APP_URL } from "@wonderhome/core/commerce/instamart/links";
import { displayAmount } from "@wonderhome/core/commerce/units";
import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { Card } from "@wonderhome/core/ui/card";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { Select } from "@wonderhome/core/ui/select";

import { matchListAction, placeOrderAction, reviewCartAction, type CartView, type MatchedLine, type Problem } from "./actions";
import { numberFormat } from "@wonderhome/core/lib/intl";

/**
 * The Instamart order flow on one screen (story 25-032), in the order a
 * person decides: where it goes, what each list line becomes, what Swiggy's
 * cart and bill say, and only then the one button that orders. Every pick is
 * the person's; the suggestion is a starting point they can change or leave
 * out. Words arrive as props in the viewer's language.
 */

export type InstamartWords = {
  deliverTo: string;
  addressFallback: string;
  searchFailed: string;
  billFree: string;
  billNoTip: string;
  billRounding: string;
  billOther: string;
  handoff: string;
  unserviceable: string;
  match: string;
  matching: string;
  matchLede: string;
  wanted: string;
  notFound: string;
  product: string;
  packs: string;
  fewer: string;
  more: string;
  leaveOut: string;
  review: string;
  reviewing: string;
  cartTitle: string;
  deliveredTo: string;
  payWith: string;
  payments: Record<"COD" | "SwiggyPay", string>;
  noPayment: string;
  overLimit: string;
  overLimitOk: string;
  place: string;
  placing: string;
  placeNote: string;
  placedDefault: string;
  placedPartial: string;
  changed: string;
  unknown: string;
  refused: string;
  problems: Record<Problem, string>;
  badge: string;
};

type Pick = { spinId: string; packs: number; include: boolean };

export function InstamartOrder({
  householdId,
  addresses,
  defaultAddressId,
  language,
  words,
}: {
  householdId: string;
  addresses: { id: string; label: string | null; line: string }[];
  defaultAddressId: string | null;
  language: string;
  words: InstamartWords;
}) {
  const [addressId, setAddressId] = useState(defaultAddressId ?? addresses[0]?.id ?? "");
  const [lines, setLines] = useState<MatchedLine[] | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [cart, setCart] = useState<CartView | null>(null);
  const [overOk, setOverOk] = useState(false);
  const [payment, setPayment] = useState<"COD" | "SwiggyPay" | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "attention"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"match" | "review" | "place" | null>(null);

  // Money is decimal and always shown to the paisa, so every line adds up (rules 9, 22).
  const rupees = useMemo(() => numberFormat(language, { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }), [language]);
  const paise = (minor: number) => rupees.format(minor / 100);
  const addressName = (address: { label: string | null }, index: number) => address.label ?? fill(words.addressFallback, { n: String(index + 1) });
  const chosenAddress = addresses.find((address) => address.id === addressId) ?? null;
  // A Swiggy warning (minimum order, address) or an item it cannot deliver stops the cart here.
  const blocked = cart ? cart.items.length === 0 || cart.warnings.length > 0 || cart.unserviceable.length > 0 : true;
  const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

  const run = (step: "match" | "review" | "place", work: () => Promise<void>) => {
    setBusy(step);
    setMessage(null);
    start(async () => {
      try {
        await work();
      } finally {
        setBusy(null);
      }
    });
  };

  const match = () =>
    run("match", async () => {
      const result = await matchListAction({ householdId, addressId });
      if ("problem" in result) return setMessage({ tone: "attention", text: words.problems[result.problem] });
      setLines(result.lines);
      setCart(null);
      setPicks(Object.fromEntries(result.lines.map((line) => [line.entryId, { spinId: line.pick?.spinId ?? line.options[0]?.spinId ?? "", packs: line.pick?.packs ?? 1, include: Boolean(line.pick) }])));
    });

  const chosen = () =>
    (lines ?? []).flatMap((line) => {
      const pick = picks[line.entryId];
      const option = line.options.find((candidate) => candidate.spinId === pick?.spinId);
      return pick?.include && option ? [{ entryId: line.entryId, spinId: option.spinId, skuId: option.skuId, packs: pick.packs }] : [];
    });

  const review = () =>
    run("review", async () => {
      const result = await reviewCartAction({ householdId, addressId, picks: chosen() });
      if ("problem" in result) return setMessage({ tone: "attention", text: words.problems[result.problem] });
      if ("refused" in result) return setMessage({ tone: "attention", text: fill(words.refused, { message: result.refused }) });
      setCart(result.cart);
      setOverOk(false);
      setPayment(result.cart.payments[0] ?? null);
    });

  const place = () =>
    run("place", async () => {
      if (!cart || !payment) return;
      const result = await placeOrderAction({ householdId, addressId, payment, reviewed: cart.fingerprint, picks: chosen(), ...(overOk && cart.overLimitMinor !== null ? { overLimitOk: cart.overLimitMinor } : {}) });
      if ("placed" in result) {
        setCart(null);
        setLines(null);
        // Swiggy asks for its own success message to be shown as it is.
        return setMessage({ tone: "info", text: result.placed.partial ? `${result.placed.message ?? words.placedDefault} ${words.placedPartial}` : (result.placed.message ?? words.placedDefault) });
      }
      if ("changed" in result) {
        setCart(null);
        return setMessage({ tone: "info", text: words.changed });
      }
      if ("overLimitMinor" in result) {
        // The limit changed since the review: shown, and asked for again.
        setOverOk(false);
        return setCart({ ...cart, overLimitMinor: result.overLimitMinor });
      }
      if ("unknown" in result) return setMessage({ tone: "attention", text: words.unknown });
      if ("refused" in result) return setMessage({ tone: "attention", text: fill(words.refused, { message: result.refused }) });
      setMessage({ tone: "attention", text: words.problems[result.problem] });
    });

  const setPick = (entryId: string, change: Partial<Pick>) => {
    setPicks((current) => ({ ...current, [entryId]: { ...current[entryId]!, ...change } }));
    setCart(null);
  };

  return (
    <div className="space-y-4">
      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}

      <Card className="space-y-3">
        {/* Picked from Swiggy's own saved addresses, each said in full (rules 15, 20); the choice is remembered. */}
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{words.deliverTo}</legend>
          {addresses.map((address, index) => (
            <label
              key={address.id}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[var(--wh-radius-sm)] border border-[var(--wh-border)] bg-[var(--wh-surface)] px-3 py-2.5 has-[:checked]:border-[var(--wh-primary)] has-[:checked]:bg-[var(--wh-primary-soft)]"
            >
              <input
                type="radio"
                name="addressId"
                value={address.id}
                checked={addressId === address.id}
                onChange={() => {
                  setAddressId(address.id);
                  setCart(null);
                  setLines(null);
                }}
                className="mt-1 size-4 shrink-0 accent-[var(--wh-primary)]"
              />
              <span className="min-w-0 space-y-0.5">
                <span className="block text-sm font-semibold">{addressName(address, index)}</span>
                {address.line ? <span className="block text-sm break-words text-[var(--wh-foreground-muted)]">{address.line}</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
        <Button type="button" onClick={match} disabled={pending || !addressId} className="w-full sm:w-auto">
          {busy === "match" ? words.matching : words.match}
        </Button>
      </Card>

      {lines ? (
        <section className="space-y-3" aria-live="polite">
          <p className="px-1 text-sm text-[var(--wh-foreground-muted)]">{words.matchLede}</p>
          <ul className="space-y-3">
            {lines.map((line) => {
              const pick = picks[line.entryId];
              const option = line.options.find((candidate) => candidate.spinId === pick?.spinId) ?? null;
              const max = option?.maxQuantity && option.maxQuantity > 0 ? Math.min(20, option.maxQuantity) : 10;
              return (
                <li key={line.entryId}>
                  <Card className={pick?.include ? "space-y-3" : "space-y-3 opacity-70"}>
                    <div className="flex items-start gap-3">
                      {option?.imageUrl ? (
                        // Swiggy's own product picture, as its search returned it.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={option.imageUrl} alt="" width={44} height={44} className="size-11 shrink-0 rounded-[var(--wh-radius-sm)] bg-white object-contain" />
                      ) : (
                        <IconTile icon={ShoppingBasket} tone="home" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold break-words">{line.name}</p>
                        <p className="text-sm text-[var(--wh-foreground-muted)]">{fill(words.wanted, { amount: sayAmount(line.quantity, line.unit, language) })}</p>
                      </div>
                      {line.options.length > 0 ? (
                        <label className="flex min-h-11 shrink-0 items-center gap-2 text-sm">
                          <input type="checkbox" className="size-5 accent-[var(--wh-primary)]" checked={!pick?.include} onChange={(event) => setPick(line.entryId, { include: !event.target.checked })} />
                          {words.leaveOut}
                        </label>
                      ) : null}
                    </div>
                    {line.options.length === 0 ? (
                      <p className="text-sm text-[var(--wh-foreground-muted)]">{line.failed ? words.searchFailed : words.notFound}</p>
                    ) : pick?.include ? (
                      <div className="space-y-3">
                      {/* The chosen product in full, wrapping: a picker may cut a long name short (rules 11, 15). */}
                      {option ? (
                        <p className="text-sm break-words">
                          <span className="font-medium">{option.name}</span>
                          <span className="text-[var(--wh-foreground-muted)]"> · {option.pack} · {rupees.format(option.price)}</span>
                        </p>
                      ) : null}
                      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                        <Select label={words.product} name={`product-${line.entryId}`} value={pick.spinId} onChange={(event) => setPick(line.entryId, { spinId: event.target.value, packs: 1 })}>
                          {line.options.map((candidate) => (
                            <option key={candidate.spinId} value={candidate.spinId}>
                              {[candidate.brand && !candidate.name.includes(candidate.brand) ? candidate.brand : null, candidate.name, candidate.pack, rupees.format(candidate.price)].filter(Boolean).join(" · ")}
                            </option>
                          ))}
                        </Select>
                        <div className="space-y-1.5">
                          <span className="block text-sm font-medium">{words.packs}</span>
                          <div className="flex items-center gap-2">
                            <button type="button" aria-label={fill(words.fewer, { name: line.name })} disabled={pick.packs <= 1} onClick={() => setPick(line.entryId, { packs: pick.packs - 1 })} className="grid size-11 place-items-center rounded-full border border-[var(--wh-border)] bg-[var(--wh-surface)] disabled:opacity-40">
                              <Minus aria-hidden className="size-4" />
                            </button>
                            <span className="min-w-8 text-center font-semibold tabular-nums" aria-live="polite">{pick.packs}</span>
                            <button type="button" aria-label={fill(words.more, { name: line.name })} disabled={pick.packs >= max} onClick={() => setPick(line.entryId, { packs: pick.packs + 1 })} className="grid size-11 place-items-center rounded-full border border-[var(--wh-border)] bg-[var(--wh-surface)] disabled:opacity-40">
                              <Plus aria-hidden className="size-4" />
                            </button>
                            {option ? <span className="text-sm text-[var(--wh-foreground-muted)] tabular-nums">{rupees.format(option.price * pick.packs)}</span> : null}
                          </div>
                        </div>
                      </div>
                      </div>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>
          <Button type="button" onClick={review} disabled={pending || chosen().length === 0} className="w-full sm:w-auto">
            {busy === "review" ? words.reviewing : words.review}
          </Button>
        </section>
      ) : null}

      {cart ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{words.cartTitle}</h2>
            <PoweredByInstamart label={words.badge} />
          </div>
          <ul className="divide-y divide-[var(--wh-border)]">
            {cart.items.map((item) => (
              <li key={item.spinId} className="flex items-start justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 break-words">
                  {item.name}
                  {item.variant ? <span className="text-[var(--wh-foreground-muted)]"> · {item.variant}</span> : null}
                  <span className="text-[var(--wh-foreground-muted)]"> × {item.quantity}</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">{rupees.format(item.price)}</span>
              </li>
            ))}
          </ul>
          {/* Swiggy's bill to the paisa: its lines, any rounding, and To pay add up (rules 9, 22). */}
          <dl className="space-y-1 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2 text-sm">
            {cart.explained.rows.map((row) => (
              <div key={row.label} className="flex justify-between gap-3">
                <dt className="text-[var(--wh-foreground-muted)]">{row.label}</dt>
                <dd className="text-right tabular-nums">{row.note === "free" ? words.billFree : row.note === "no_tip" ? words.billNoTip : row.minor !== null ? paise(row.minor) : row.text}</dd>
              </div>
            ))}
            {cart.explained.roundingMinor !== 0 ? (
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--wh-foreground-muted)]">{words.billRounding}</dt>
                <dd className="tabular-nums">{paise(cart.explained.roundingMinor)}</dd>
              </div>
            ) : null}
            {cart.explained.otherMinor !== 0 ? (
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--wh-foreground-muted)]">{words.billOther}</dt>
                <dd className="tabular-nums">{paise(cart.explained.otherMinor)}</dd>
              </div>
            ) : null}
            {cart.explained.toPayMinor !== null ? (
              <div className="flex justify-between gap-3 border-t border-[var(--wh-border)] pt-1 font-semibold">
                <dt>{cart.explained.toPayLabel}</dt>
                <dd className="tabular-nums">{paise(cart.explained.toPayMinor)}</dd>
              </div>
            ) : null}
          </dl>
          {cart.warnings.map((warning) => (
            <Alert key={warning} tone="info">
              {warning}
            </Alert>
          ))}
          {/* Items Swiggy cannot deliver here are named, so the person knows what to leave out. */}
          {cart.unserviceable.length > 0 ? <Alert tone="attention">{fill(words.unserviceable, { names: cart.unserviceable.join(", ") })}</Alert> : null}
          {/* Where it goes, as the person knows it: the address they picked, never Swiggy's id for it. */}
          {chosenAddress ? (
            <p className="text-sm break-words">{fill(words.deliveredTo, { address: [addressName(chosenAddress, addresses.indexOf(chosenAddress)), chosenAddress.line].filter(Boolean).join(" · ") })}</p>
          ) : cart.deliverTo ? (
            <p className="text-sm break-words">{fill(words.deliveredTo, { address: cart.deliverTo })}</p>
          ) : null}
          {!blocked && cart.overLimitMinor !== null ? <Alert tone="attention">{fill(words.overLimit, { limit: paise(cart.overLimitMinor) })}</Alert> : null}
          {blocked ? null : cart.payments.length === 0 ? (
            // Instamart takes only UPI for this cart. The cart is already in the person's Swiggy
            // account, so the one thing to do is finish it there; WonderHome never pays.
            <div className="space-y-3">
              <Alert tone="info">{words.noPayment}</Alert>
              <a
                href={SWIGGY_INSTAMART_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--wh-radius-sm)] bg-[var(--wh-primary)] px-4 text-sm font-medium text-[var(--wh-primary-foreground)] hover:bg-[var(--wh-primary-hover)] sm:w-auto"
              >
                {words.handoff}
                <ExternalLink aria-hidden className="size-4" />
              </a>
            </div>
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{words.payWith}</legend>
                <div className="flex flex-wrap gap-2">
                  {cart.payments.map((method) => (
                    <label key={method} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--wh-radius-pill)] border border-[var(--wh-border)] bg-[var(--wh-surface)] px-4 text-sm has-[:checked]:border-[var(--wh-primary)] has-[:checked]:bg-[var(--wh-primary-soft)]">
                      <input type="radio" name="payment" value={method} checked={payment === method} onChange={() => setPayment(method)} className="accent-[var(--wh-primary)]" />
                      {words.payments[method]}
                    </label>
                  ))}
                </div>
              </fieldset>
              {cart.overLimitMinor !== null ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                  <input type="checkbox" checked={overOk} onChange={(event) => setOverOk(event.target.checked)} className="size-5 accent-[var(--wh-primary)]" />
                  {words.overLimitOk}
                </label>
              ) : null}
              <p className="text-xs text-[var(--wh-foreground-subtle)]">{words.placeNote}</p>
              <Button type="button" onClick={place} disabled={pending || !payment || (cart.overLimitMinor !== null && !overOk)} className="w-full sm:w-auto">
                {busy === "place" ? words.placing : words.place}
              </Button>
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}

/** 1000 g as "1 kg", 2000 ml as "2 l": the list's own amount in the unit a person says. */
function sayAmount(quantity: number, unit: string, language: string): string {
  const shown = displayAmount({ quantity, unit });
  return `${numberFormat(language, { maximumFractionDigits: 3 }).format(shown.quantity)} ${shown.unit}`;
}

/** Swiggy's required attribution: the square Instamart logo before the exact words, kept together. */
export function PoweredByInstamart({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm font-medium text-[var(--wh-foreground)]">
      {/* Decorative: the words beside it say it once. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/instamart.png" alt="" width={24} height={24} className="size-6 rounded-[5px]" />
      {label}
    </span>
  );
}

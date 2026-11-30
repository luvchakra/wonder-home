import { McpError, mcpSession, type McpSession, type ToolEnvelope } from "./mcp";

/**
 * Instamart as WonderHome sees it (story 25-032): the handful of Swiggy tools
 * the order flow uses, each answer read into a small typed shape. Only what a
 * screen shows is kept, and only for the request: an address line and a
 * phone number are shown to the person who owns that Swiggy account and
 * never stored.
 *
 * `InstamartPort` is the seam. `liveInstamart` calls Swiggy's MCP server with
 * one member's access token; `fixtureInstamart` is a deterministic stand-in
 * for tests and local QA that never places a real order.
 */

export type InstamartAddress = { id: string; label: string | null; line: string };

/** Swiggy's addresses, its own default first when it names one. */
export type InstamartAddressBook = { addresses: InstamartAddress[]; defaultId: string | null };

export type InstamartVariant = {
  spinId: string;
  skuId: string;
  name: string;
  brand: string | null;
  /** Swiggy's own wording of the pack: "500 g", "1 L", "6 pcs". */
  pack: string;
  /** Price in rupees (the major unit), as Swiggy reports it. */
  price: number;
  mrp: number | null;
  inStock: boolean;
  imageUrl: string | null;
  maxQuantity: number | null;
};

export type InstamartCartItem = { spinId: string; skuId: string; name: string; variant: string | null; quantity: number; inStock: boolean; price: number; mrp: number | null; imageUrl: string | null };

export type InstamartCart = {
  cartId: string | null;
  items: InstamartCartItem[];
  /** Swiggy's bill as Swiggy words it: item total, delivery, handling, discounts. */
  bill: { label: string; value: string }[];
  toPay: { label: string; value: string } | null;
  /** What Swiggy will charge, in rupees, when it can be read as a number. */
  total: number | null;
  /** Where it will be delivered, as Swiggy words it; shown, never stored. Never an id. */
  deliverTo: string | null;
  /** The id of the address the cart is set to, when Swiggy says it. */
  addressId: string | null;
  warnings: string[];
  unserviceable: string[];
  /** Payment groups Swiggy says are available now, among the ones WonderHome can complete. */
  payments: InstamartPayment[];
  /** Swiggy's own id for cash on delivery, passed back at checkout when Swiggy gave one. */
  codId?: string | null;
};

/** WonderHome completes cash on delivery and Swiggy Money; UPI needs a payment hand-off it does not do yet. */
export type InstamartPayment = "COD" | "SwiggyPay";

export type InstamartPlaced = { orderIds: string[]; failed: number; total: number | null; message: string | null; paymentMethod: string };

export type InstamartOrderState = { orderId: string; statusText: string; total: number | null; items: { name: string; quantity: number; removed: boolean }[] };

export type InstamartPort = {
  addresses(): Promise<InstamartAddressBook>;
  search(query: string, addressId: string): Promise<InstamartVariant[]>;
  /** Replaces the whole Instamart cart with these lines, then reads it back. */
  setCart(addressId: string, lines: { spinId: string; skuId: string; quantity: number }[]): Promise<InstamartCart>;
  cart(): Promise<InstamartCart>;
  /** Places the order. Called once per confirmed tap; never retried. */
  checkout(addressId: string, payment: InstamartPayment): Promise<InstamartPlaced>;
  order(orderId: string): Promise<InstamartOrderState>;
};

/** A domain failure Swiggy reported (out of stock, below the minimum order, not serviceable), worded by Swiggy. */
export class InstamartRefusal extends Error {
  constructor(readonly swiggyMessage: string) {
    super("instamart refused");
  }
}

export { McpError };

export function liveInstamart(input: { endpoint: string; accessToken: string; fetch?: typeof fetch }): InstamartPort {
  const session: McpSession = mcpSession(input);
  const call = async (name: string, args?: Record<string, unknown>, timeoutMs?: number) => unwrap(await session.callTool(name, args, { timeoutMs }));
  let codId: string | null = null;
  /**
   * Swiggy's docs: the cart "may not contain the full live payment list";
   * `get_payment_options` is the source. Read it with every cart, so a cart
   * that takes cash is never mistaken for a UPI-only one. When it cannot be
   * read, the cart's own list stands.
   */
  const withPayments = async (cart: InstamartCart): Promise<InstamartCart> => {
    if (cart.items.length === 0) return cart;
    const options = await session
      .callTool("get_payment_options", {})
      .then((envelope) => (envelope.success ? readPaymentOptions(envelope.data) : null))
      .catch(() => null);
    if (!options) return cart;
    codId = options.codId;
    const payments = (["COD", "SwiggyPay"] as const).filter((method) => cart.payments.includes(method) || options.payments.includes(method));
    return { ...cart, payments, codId: options.codId };
  };
  return {
    async addresses() {
      return readAddressBook(await call("get_addresses", { page: 1, pageSize: 10 }));
    },
    async search(query, addressId) {
      return readSearch(await call("search_products", { query: query.slice(0, 80), addressId }));
    },
    async setCart(addressId, lines) {
      return withPayments(readCart(await call("update_cart", { selectedAddressId: addressId, items: lines.map(({ spinId, skuId, quantity }) => ({ spinId, skuId, quantity })) })));
    },
    async cart() {
      return withPayments(readCart(await call("get_cart")));
    },
    async checkout(addressId, payment) {
      // Swiggy asks for its own success message to be shown as it is, so the envelope's message is kept.
      // Cash on delivery goes by the id Swiggy's payment options gave, when they gave one.
      const paymentMethod = payment === "COD" ? (codId ?? "COD") : payment;
      const envelope = await session.callTool("checkout", { addressId, paymentMethod }, { timeoutMs: 30_000 });
      const placed = readPlaced(unwrap(envelope), payment);
      return { ...placed, message: envelope.success ? envelope.message : null };
    },
    async order(orderId) {
      return readOrder(await call("get_order_details", { orderId }));
    },
  };
}

function unwrap(envelope: ToolEnvelope): unknown {
  if (!envelope.success) throw new InstamartRefusal(envelope.error);
  return envelope.data;
}

// --- Reading Swiggy's answers -------------------------------------------------

type Loose = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" ? rupees(value) : null);

/** "₹1,234.50", "1234.5" or "−₹20" in rupees; null when it is not a number. */
export function rupees(text: string): number | null {
  const cleaned = text.replace(/[\u2212\u2013]/g, "-").replace(/[₹,\s]|Rs\.?|INR/gi, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

export function readAddresses(data: unknown): InstamartAddress[] {
  return readAddressBook(data).addresses;
}

/** Swiggy's `get_addresses`: `addresses[]` of id, addressLine, addressTag/addressCategory, and `resolution.defaultAddressId`. */
export function readAddressBook(data: unknown): InstamartAddressBook {
  const root = (data ?? {}) as Loose;
  const list = (root.addresses ?? []) as Loose[];
  const addresses = list
    .map((row) => ({ id: str(row.id) ?? str(row.addressId), label: str(row.addressTag) ?? str(row.addressCategory) ?? str(row.annotation), line: str(row.addressLine) ?? str(row.address) ?? "" }))
    .filter((row): row is InstamartAddress => Boolean(row.id));
  const named = str((root.resolution as Loose | undefined)?.defaultAddressId);
  return { addresses, defaultId: named && addresses.some((address) => address.id === named) ? named : null };
}

/** An opaque id ("clcr4hhck2brsvvebi6g"), never something to show a person as an address. */
export function looksLikeId(text: string): boolean {
  return !/[\s,]/.test(text) && /\d/.test(text) && /[a-z]/i.test(text);
}

/** Swiggy's `get_payment_options`: which of cash and Swiggy Money it offers for this cart now. */
export function readPaymentOptions(data: unknown): { payments: InstamartPayment[]; codId: string | null } {
  const root = (data ?? {}) as Loose;
  const cod = root.cod as Loose | undefined;
  const money = root.swiggyMoney as Loose | undefined;
  const all = ((root.allMethods ?? []) as Loose[]).filter((method) => method.enabled !== false).map((method) => String(method.id ?? ""));
  const payments: InstamartPayment[] = [];
  const codOn = cod?.available === true || all.some((id) => /^(cod|cash)/i.test(id));
  if (codOn) payments.push("COD");
  if (money?.available === true || all.some((id) => /swiggy ?(pay|money)/i.test(id))) payments.push("SwiggyPay");
  return { payments, codId: codOn ? (str(cod?.id) ?? null) : null };
}

export function readSearch(data: unknown): InstamartVariant[] {
  const products = ((data as Loose | null)?.products ?? []) as Loose[];
  const variants: InstamartVariant[] = [];
  for (const product of products) {
    for (const variation of ((product.variations ?? product.variants ?? []) as Loose[])) {
      const spinId = str(variation.spinId);
      const skuId = str(variation.skuId);
      const price = variation.price as Loose | undefined;
      const offer = num(price?.offerPrice) ?? num(price?.mrp);
      if (!spinId || !skuId || offer === null) continue;
      variants.push({
        spinId,
        skuId,
        name: str(variation.displayName) ?? str(product.displayName) ?? "",
        brand: str(variation.brandName) ?? str(product.brand),
        pack: str(variation.quantityDescription) ?? "",
        price: offer,
        mrp: num(price?.mrp),
        inStock: variation.isInStockAndAvailable !== false && product.inStock !== false,
        imageUrl: str(variation.imageUrl),
        maxQuantity: num(variation.maxQuantity),
      });
    }
  }
  return variants.slice(0, 30);
}

export function readCart(data: unknown): InstamartCart {
  const cart = (data ?? {}) as Loose;
  const items = ((cart.items ?? []) as Loose[])
    .map((item) => ({
      spinId: str(item.spinId) ?? "",
      skuId: str(item.skuId) ?? "",
      name: str(item.itemName) ?? "",
      variant: str(item.itemVariant),
      quantity: num(item.quantity) ?? 0,
      inStock: item.isInStockAndAvailable !== false,
      price: num(item.discountedFinalPrice) ?? num(item.mrp) ?? 0,
      mrp: num(item.mrp),
      imageUrl: str(item.imageUrl),
    }))
    .filter((item) => item.spinId && item.quantity > 0);
  const breakdown = (cart.billBreakdown ?? {}) as Loose;
  const bill = ((breakdown.lineItems ?? []) as Loose[])
    .map((line) => ({ label: str(line.label) ?? "", value: str(line.value) ?? String(line.value ?? "") }))
    .filter((line) => line.label);
  const toPayRaw = breakdown.toPay as Loose | undefined;
  const toPay = toPayRaw && str(toPayRaw.label) ? { label: str(toPayRaw.label)!, value: str(toPayRaw.value) ?? String(toPayRaw.value ?? "") } : null;
  const details = cart.selectedAddressDetails as Loose | undefined;
  const warning = cart.cartWarning as Loose | undefined;
  const methods = new Set<string>([
    ...((cart.availablePaymentMethods ?? []) as unknown[]).filter((value): value is string => typeof value === "string"),
    ...(((cart.paymentOptions as Loose | null)?.allMethods ?? []) as Loose[]).filter((method) => method.enabled !== false).map((method) => String(method.id ?? "")),
  ]);
  const payments: InstamartPayment[] = [];
  if ([...methods].some((method) => /^(cod|cash)/i.test(method))) payments.push("COD");
  if ([...methods].some((method) => /swiggy ?(pay|money)/i.test(method))) payments.push("SwiggyPay");
  return {
    cartId: str(cart.cartId),
    items,
    bill,
    toPay,
    total: (toPay ? rupees(toPay.value) : null) ?? num(cart.cartTotalAmount),
    // Swiggy's `selectedAddress` can be the address id itself; an id is never shown as where it goes.
    deliverTo: (details ? [str(details.flatNo), str(details.address), str(details.area), str(details.city)].filter(Boolean).join(", ") || null : null) ?? readableOnly(str(cart.selectedAddress)),
    addressId: str(details?.id) ?? (str(cart.selectedAddress) && looksLikeId(str(cart.selectedAddress)!) ? str(cart.selectedAddress) : null),
    warnings: [str(cart.addressWarning), str(warning?.message), cart.cartAbsent ? str(cart.cartAbsentReason) : null].filter((line): line is string => Boolean(line)),
    unserviceable: ((cart.unserviceableItems ?? []) as Loose[]).map((item) => str(item.itemName)).filter((name): name is string => Boolean(name)),
    payments,
  };
}

function readableOnly(text: string | null): string | null {
  return text && !looksLikeId(text) ? text : null;
}

// --- The bill, as arithmetic someone can explain (rules 9 and 22) ------------------

export type BillRow = { label: string; minor: number | null; note: "free" | "no_tip" | null; text: string | null };

/**
 * Swiggy's bill in paise, line by line, so the lines add up to what it
 * charges: a sub-rupee gap is Swiggy rounding and gets its own "Rounding"
 * line; a larger one is said as "Other changes by Swiggy". A tip Swiggy
 * offers ("Add a tip") is no tip: WonderHome does not set one.
 */
export type ExplainedBill = { rows: BillRow[]; roundingMinor: number; otherMinor: number; toPayLabel: string | null; toPayMinor: number | null };

export function explainBill(cart: Pick<InstamartCart, "bill" | "toPay">): ExplainedBill {
  const rows: BillRow[] = cart.bill.map((line) => {
    const amount = rupees(line.value);
    if (amount !== null) return { label: line.label, minor: Math.round(amount * 100), note: null, text: null };
    if (/tip/i.test(line.label)) return { label: line.label, minor: 0, note: "no_tip", text: null };
    if (/^\s*free\s*$/i.test(line.value)) return { label: line.label, minor: 0, note: "free", text: null };
    return { label: line.label, minor: null, note: null, text: line.value };
  });
  const toPayAmount = cart.toPay ? rupees(cart.toPay.value) : null;
  const toPayMinor = toPayAmount === null ? null : Math.round(toPayAmount * 100);
  const sum = rows.reduce((total, row) => total + (row.minor ?? 0), 0);
  const gap = toPayMinor === null || rows.length === 0 ? 0 : toPayMinor - sum;
  const rounding = Math.abs(gap) < 100 ? gap : 0;
  return { rows, roundingMinor: rounding, otherMinor: gap - rounding, toPayLabel: cart.toPay?.label ?? null, toPayMinor };
}

export function readPlaced(data: unknown, payment: string): InstamartPlaced {
  const placed = (data ?? {}) as Loose;
  if (placed.status === "PENDING_PAYMENT") throw new InstamartRefusal("This payment needs the Swiggy app.");
  if (Array.isArray(placed.orders)) {
    const orders = placed.orders as Loose[];
    const ids = orders.map((order) => str(order.orderId)).filter((id): id is string => Boolean(id) );
    return { orderIds: ids, failed: orders.length - ids.length, total: num(placed.cartTotal), message: null, paymentMethod: str(placed.paymentMethod) ?? payment };
  }
  const id = str(placed.orderId);
  if (!id) throw new InstamartRefusal("Instamart did not confirm the order.");
  return { orderIds: [id], failed: 0, total: num(placed.cartTotal), message: null, paymentMethod: str(placed.paymentMethod) ?? payment };
}

export function readOrder(data: unknown): InstamartOrderState {
  const order = (data ?? {}) as Loose;
  return {
    orderId: str(order.orderId) ?? "",
    statusText: str(order.status) ?? "",
    total: num(order.totalBill) ?? (str((order.bill as Loose | undefined)?.grandTotal) ? rupees(String((order.bill as Loose).grandTotal)) : null),
    items: ((order.items ?? []) as Loose[]).map((item) => ({ name: str(item.name) ?? "", quantity: num(item.quantity) ?? 0, removed: item.removed === true })),
  };
}

/**
 * Swiggy's human-readable status as one of the orders table's states. Only
 * ever moves an order forward (`canTransition` decides that); a wording it
 * does not know leaves the order where it is.
 */
export function orderStatusFrom(text: string): "placed" | "confirmed" | "shipped" | "delivered" | "cancelled" | "failed" | null {
  const words = text.toLowerCase();
  if (!words) return null;
  if (/cancel|refund/.test(words)) return "cancelled";
  if (/fail|declin|reject/.test(words)) return "failed";
  if (/out for delivery|on the way|picked up|dispatched|arriving|rider/.test(words)) return "shipped";
  if (/deliver(ed)?\b/.test(words) && !/deliver(ing|y)\b/.test(words)) return "delivered";
  if (/confirm|accept|pack|prepar|process/.test(words)) return "confirmed";
  if (/placed|received|created/.test(words)) return "placed";
  return null;
}

// --- The fixture ----------------------------------------------------------------

const FIXTURE_CATALOGUE: { keywords: string[]; variants: Omit<InstamartVariant, "spinId" | "skuId" | "inStock" | "imageUrl" | "maxQuantity">[] }[] = [
  { keywords: ["milk", "doodh"], variants: [{ name: "Amul Taaza Toned Milk", brand: "Amul", pack: "500 ml", price: 28, mrp: 28 }, { name: "Amul Taaza Toned Milk", brand: "Amul", pack: "1 L", price: 56, mrp: 56 }] },
  { keywords: ["egg", "anda"], variants: [{ name: "Farm Fresh Eggs", brand: "Eggoz", pack: "6 pcs", price: 72, mrp: 80 }, { name: "Farm Fresh Eggs", brand: "Eggoz", pack: "12 pcs", price: 138, mrp: 150 }] },
  { keywords: ["rice", "chawal", "basmati"], variants: [{ name: "Daawat Rozana Basmati Rice", brand: "Daawat", pack: "1 kg", price: 119, mrp: 140 }, { name: "Daawat Rozana Basmati Rice", brand: "Daawat", pack: "5 kg", price: 545, mrp: 650 }] },
  { keywords: ["tomato", "tamatar"], variants: [{ name: "Fresh Tomato", brand: null, pack: "500 g", price: 24, mrp: 30 }, { name: "Fresh Tomato", brand: null, pack: "1 kg", price: 46, mrp: 60 }] },
  { keywords: ["onion", "pyaz"], variants: [{ name: "Fresh Onion", brand: null, pack: "1 kg", price: 38, mrp: 45 }] },
  { keywords: ["bread"], variants: [{ name: "Harvest Gold White Bread", brand: "Harvest Gold", pack: "400 g", price: 40, mrp: 40 }] },
  { keywords: ["atta", "flour", "wheat"], variants: [{ name: "Aashirvaad Whole Wheat Atta", brand: "Aashirvaad", pack: "5 kg", price: 245, mrp: 290 }] },
  { keywords: ["banana", "kela"], variants: [{ name: "Robusta Banana", brand: null, pack: "6 pcs", price: 42, mrp: 50 }] },
];

/**
 * A made-up Instamart for tests and QA (`WONDERHOME_INSTAMART=fixture`): one
 * home address, a small catalogue, a cart kept in this server's memory per
 * account, and
 * an order that is "placed" without leaving the machine.
 */
/** The practice store offers only UPI from this item total, like the owner's ₹1,566 cart on 30 Nov. */
export const FIXTURE_UPI_ONLY_FROM = 1000;

const fixtureCarts = new Map<string, { spinId: string; skuId: string; quantity: number }[]>();

export function fixtureInstamart(account = "fixture"): InstamartPort {
  let lines = fixtureCarts.get(account) ?? [];
  const keep = (next: typeof lines) => {
    lines = next;
    fixtureCarts.set(account, next);
  };
  const variants = FIXTURE_CATALOGUE.flatMap((entry, i) =>
    entry.variants.map((variant, j) => ({ ...variant, spinId: `fx-spin-${i}-${j}`, skuId: `fx-sku-${i}-${j}`, inStock: true, imageUrl: null, maxQuantity: 10, keywords: entry.keywords })),
  );
  const cartOf = (): InstamartCart => {
    const items = lines
      .map((line) => {
        const variant = variants.find((candidate) => candidate.spinId === line.spinId);
        const item: InstamartCartItem | null = variant ? { spinId: variant.spinId, skuId: variant.skuId, name: variant.name, variant: variant.pack, quantity: line.quantity, inStock: true, price: variant.price * line.quantity, mrp: (variant.mrp ?? variant.price) * line.quantity, imageUrl: null } : null;
        return item;
      })
      .filter((item): item is InstamartCartItem => item !== null);
    // Shaped like Swiggy's real answers: a paise handling fee, a tip offer, a
    // whole-rupee "To Pay", the address as its id, and UPI only on a large cart.
    const itemTotal = items.reduce((sum, item) => sum + item.price, 0);
    const handling = items.length > 0 ? 3.01 : 0;
    const delivery = itemTotal >= 199 || items.length === 0 ? 0 : 30;
    const total = Math.round(itemTotal + handling + delivery);
    return {
      cartId: items.length > 0 ? "fx-cart" : null,
      items,
      bill: [
        { label: "Item Total", value: `₹${itemTotal.toFixed(2)}` },
        { label: "Handling Fee", value: `₹${handling.toFixed(2)}` },
        { label: "Delivery Partner Tip", value: "Add a tip" },
        { label: "Delivery Partner Fee", value: delivery === 0 ? "FREE" : `₹${delivery.toFixed(2)}` },
      ],
      toPay: { label: "To Pay", value: `₹${total}` },
      total,
      deliverTo: null,
      addressId: lines.length > 0 ? "fxhome7k2q9" : null,
      warnings: itemTotal > 0 && itemTotal < 99 ? ["Add items worth ₹99 or more to place this order."] : [],
      unserviceable: [],
      payments: itemTotal >= FIXTURE_UPI_ONLY_FROM ? [] : ["COD", "SwiggyPay"],
    };
  };
  return {
    async addresses() {
      return {
        addresses: [
          { id: "fxhome7k2q9", label: "Home", line: "Flat 12, Sample Apartments, 80 Feet Road, Indiranagar, Bengaluru 560038" },
          { id: "fxwork3m8p1", label: "Work", line: "4th Floor, Example Tech Park, Outer Ring Road, Bellandur, Bengaluru 560103" },
        ],
        defaultId: "fxhome7k2q9",
      };
    },
    async search(query) {
      const words = query.toLowerCase();
      return variants.filter((variant) => variant.keywords.some((keyword) => words.includes(keyword))).map(({ keywords: _keywords, ...variant }) => variant);
    },
    async setCart(_addressId, next) {
      keep(next.filter((line) => line.quantity > 0));
      return cartOf();
    },
    async cart() {
      return cartOf();
    },
    async checkout() {
      const cart = cartOf();
      if (cart.items.length === 0) throw new InstamartRefusal("Your cart is empty.");
      if ((cart.total ?? 0) < 99) throw new InstamartRefusal("Add items worth ₹99 or more to place this order.");
      if (cart.payments.length === 0) throw new InstamartRefusal("This payment needs the Swiggy app.");
      keep([]);
      return { orderIds: [`FX${Date.now()}`], failed: 0, total: cart.total, message: "Instamart order placed successfully", paymentMethod: "COD" };
    },
    async order(orderId) {
      return { orderId, statusText: "Order placed", total: null, items: [] };
    },
  };
}

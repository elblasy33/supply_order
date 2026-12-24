import type { Entry } from "./offline/outbox";
import type { Product, Uom } from "./types";

/** Salesman mode: what the phone holds (`van_pack`), and the arithmetic on it. Runs without a network, so nothing here asks a server. */
export type VanCustomer = {
  id: number; name: string; phone: string; address: string; pricelist: number | null; credit_limit: number;
  balance: number; overdue: number; overdue_days: number; oldest_due: string | null;
};
export type VanProduct = Product & { price: number; on_hand: number; free: number };
export type VanInvoice = { id: number; name: string; partner_id: number; date: string; due: string; residual: number };
export type VisitResult = "sale" | "collect" | "no_need" | "closed" | "later" | "other";
export type VanVisit = {
  id: number; key: string; date: string; result: VisitResult; partner: { id: number; name: string }; note: string;
  sale: { id: number; name: string } | null; invoice: { id: number; name: string } | null; payment: { id: number; name: string } | null;
  amount_sale: number; amount_paid: number; notice: string;
};
export type VanClose = {
  id: number; van: { id: number; name: string }; state: "submitted" | "accepted"; user: string; date: string; expected_cash: number; counted_cash: number;
  cash_difference: number; note: string; sale_count: number; sale_total: number; collected_total: number; visit_count: number; stock_differences: number;
  payment: { id: number; name: string } | null; accepted_by: string;
  lines?: { product: { id: number; name: string }; uom: string; expected: number; counted: number; difference: number }[];
};
export type VanPack = {
  van: { id: number; name: string; warehouse: { id: number; name: string } }; made_at: string; day: string; currency: string;
  customers: VanCustomer[]; products: VanProduct[]; prices: Record<string, Record<string, number>>; invoices: VanInvoice[];
  route: { partner_id: number; days: string }[]; today: VanVisit[]; cash: number; closing: VanClose | null;
  /** added by the web server */
  may_price: boolean;
};
export type VanRow = {
  id: number; name: string; active: boolean; warehouse: { id: number; name: string }; journal: { id: number; name: string }; cash: number;
  ext_user: { id: number; name: string } | null; route: { partner: { id: number; name: string }; days: string }[];
  today: { planned: number; visited: number; customers: number; sales: number; collected: number; notices: number }; last_close: string | null;
};

export type SaleLine = { product_id: number; name: string; uom_id: number; uom: string; ratio: number; quantity: number; price_unit: number; discount: number };
export type SyncPayload = {
  sale: { partner_id: number; partner: string; lines: SaleLine[]; paid: number; total: number; note?: string };
  collect: { partner_id: number; partner: string; amount: number; invoice_id?: number; invoice?: string; note?: string };
  visit: { partner_id: number; partner: string; result: Exclude<VisitResult, "sale" | "collect">; note?: string };
  count: { id: number; name: string; lines: { move_id: number; quantity?: number; entries?: { quantity: number; lot_name?: string }[] }[] };
};
export type SyncKind = keyof SyncPayload;

/** Half a piastre goes up, as Odoo does it: 3 × 1.005 is 3.02 although the machine holds 3.01499…. */
export const round2 = (n: number) => (Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-6)) / 100;
export const lineTotal = (l: Pick<SaleLine, "quantity" | "price_unit" | "discount">) => round2(l.quantity * l.price_unit * (1 - l.discount / 100));
export const saleTotal = (lines: Pick<SaleLine, "quantity" | "price_unit" | "discount">[]) => round2(lines.reduce((s, l) => s + lineTotal(l), 0));

/** The customer's own price list when it says otherwise, per `uom`. */
export function priceOf(pack: VanPack, product: VanProduct, uom: Pick<Uom, "ratio"> | undefined, customer?: VanCustomer) {
  const own = customer?.pricelist ? pack.prices[customer.pricelist]?.[product.id] : undefined;
  return round2((own ?? product.price) * (uom?.ratio ?? 1));
}

/** Monday = 0, as the server counts. */
export const weekday = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
export const onRoute = (pack: VanPack, day: string) => pack.route.filter((s) => !s.days || s.days.includes(String(weekday(day)))).map((s) => s.partner_id);

const isKind = <K extends SyncKind>(e: Entry, kind: K): e is Entry<K> => e.kind === kind;
export const visitOf = (e: Entry): VanVisit | null => {
  const base = { id: 0, key: e.key, date: e.at, sale: null, invoice: null, payment: null, amount_sale: 0, amount_paid: 0, notice: "", note: "" };
  if (isKind(e, "sale")) return { ...base, result: "sale", partner: { id: e.payload.partner_id, name: e.payload.partner }, amount_sale: e.payload.total, amount_paid: e.payload.paid, note: e.payload.note ?? "" };
  if (isKind(e, "collect")) return { ...base, result: "collect", partner: { id: e.payload.partner_id, name: e.payload.partner }, amount_paid: e.payload.amount, note: e.payload.note ?? "" };
  if (isKind(e, "visit")) return { ...base, result: e.payload.result, partner: { id: e.payload.partner_id, name: e.payload.partner }, note: e.payload.note ?? "" };
  return null;
};

/** The pack as it stands after what was done on this device since: stock, cash, balances and today's list. */
export function withPending(pack: VanPack, entries: Entry[]): VanPack {
  const known = new Set(pack.today.map((v) => v.key));
  const mine = entries.filter((e) => e.kind !== "count" && !known.has(e.key));
  if (mine.length === 0) return pack;
  const out = new Map<number, number>(), owed = new Map<number, number>(), paidOff = new Map<number, number>();
  const add = (m: Map<number, number>, k: number, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  let cash = pack.cash;
  for (const e of mine) {
    if (isKind(e, "sale")) {
      for (const l of e.payload.lines) add(out, l.product_id, l.quantity * l.ratio);
      add(owed, e.payload.partner_id, e.payload.total - e.payload.paid);
      cash += e.payload.paid;
    } else if (isKind(e, "collect")) {
      add(owed, e.payload.partner_id, -e.payload.amount);
      if (e.payload.invoice_id) add(paidOff, e.payload.invoice_id, e.payload.amount);
      cash += e.payload.amount;
    }
  }
  return {
    ...pack, cash: round2(cash),
    products: pack.products.map((p) => (out.has(p.id) ? { ...p, on_hand: p.on_hand - out.get(p.id)!, free: p.free - out.get(p.id)! } : p)),
    customers: pack.customers.map((c) => (owed.has(c.id) ? { ...c, balance: round2(c.balance + owed.get(c.id)!) } : c)),
    invoices: pack.invoices.map((i) => (paidOff.has(i.id) ? { ...i, residual: round2(i.residual - paidOff.get(i.id)!) } : i)).filter((i) => i.residual > 0),
    today: [...mine.map(visitOf).filter((v) => v !== null), ...pack.today].sort((a, b) => b.date.localeCompare(a.date)),
  };
}

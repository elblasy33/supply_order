import "server-only";
import type { Permission } from "./permissions";
import { seesAdvancePrices } from "./permissions";
import type { AdvanceDoc, AdvanceSummary, DashboardData, Invoice, InvoiceSummary, LookupProduct, OrderSummary, PriceQuote, PartnerProfile, PartnerStatus, PendingDocument, ProductInsight, ReturnDoc, ReturnSource, ReturnSummary, StockRow, SupplyOrder, TradeOrder, TradeSummary } from "./types";

/**
 * Prices a user may not see never leave the web server: they are zeroed here, and the screen is told
 * (``prices_hidden``) so it hides the columns instead of showing zeros.
 * Sale prices need ``prices.sale``; purchase prices and costs need ``prices.cost``.
 */
type Perms = Set<Permission> | { has: (p: Permission) => boolean };

export function canSeePrices(perms: Perms, orderType: "sale" | "purchase") {
  return perms.has(orderType === "sale" ? "prices.sale" : "prices.cost");
}

export function redactOrder<T extends OrderSummary | SupplyOrder>(order: T, perms: Perms): T {
  if (canSeePrices(perms, order.order_type)) return order;
  const out = { ...order, prices_hidden: true, amount_untaxed: 0, amount_tax: 0, amount_total: 0 };
  if ("lines" in out && Array.isArray(out.lines)) {
    out.lines = out.lines.map((l) => ({ ...l, price_unit: 0, discount: 0, subtotal: 0 }));
    out.uninvoiced_amount = 0;
  }
  return out as T;
}

export function redactProducts<T extends LookupProduct>(items: T[], perms: Perms): T[] {
  const sale = perms.has("prices.sale"), cost = perms.has("prices.cost");
  if (sale && cost) return items;
  return items.map((p) => ({ ...p, sale_price: sale ? p.sale_price : 0, cost: cost ? p.cost : 0, discount: undefined }));
}

export const invoiceSide = (kind: InvoiceSummary["kind"]) => (kind.startsWith("vendor") ? "purchase" : "sale") as "sale" | "purchase";

export function redactInvoice<T extends InvoiceSummary | Invoice>(invoice: T, perms: Perms): T {
  if (canSeePrices(perms, invoiceSide(invoice.kind))) return invoice;
  const out = { ...invoice, prices_hidden: true, amount_untaxed: 0, amount_tax: 0, amount_total: 0, amount_residual: 0 };
  if ("lines" in out) out.lines = out.lines.map((l) => ({ ...l, price_unit: 0, discount: 0, subtotal: 0, total: 0 }));
  return out as T;
}

/** The stock stays (it is not a price); prices only for who may see that kind. */
export function redactQuotes(quotes: PriceQuote[], kind: "sale" | "purchase", perms: Perms): PriceQuote[] {
  return canSeePrices(perms, kind) ? quotes : quotes.map((q) => ({ ...q, price_unit: null, discount: null }));
}

export function redactInsight(data: Omit<ProductInsight, "hidden">, perms: Perms): ProductInsight {
  const sale = perms.has("prices.sale"), cost = perms.has("prices.cost");
  return {
    ...data,
    cost: cost ? data.cost : null,
    sale_price: sale ? data.sale_price : null,
    vendor_prices: cost ? data.vendor_prices : [],
    purchase_history: cost ? data.purchase_history : [],
    sale_history: sale ? data.sale_history : [],
    hidden: { cost: !cost, sale: !sale },
  };
}

export function redactTrade<T extends TradeSummary | TradeOrder>(order: T, perms: Perms): T {
  if (canSeePrices(perms, order.kind)) return order;
  const out = { ...order, prices_hidden: true, amount_untaxed: 0, amount_tax: 0, amount_total: 0 };
  if ("lines" in out && Array.isArray(out.lines)) out.lines = out.lines.map((l) => ({ ...l, price_unit: 0, discount: 0, subtotal: 0, total: 0 }));
  if ("invoices" in out && Array.isArray(out.invoices)) out.invoices = out.invoices.map((i) => ({ ...i, amount_total: 0 }));
  return out as T;
}

export function redactAdvance<T extends AdvanceSummary | AdvanceDoc>(doc: T, perms: Perms): T {
  if (seesAdvancePrices(perms, doc.kind)) return doc;
  const out = { ...doc, prices_hidden: true, amount_untaxed: 0, amount_total: 0 };
  if ("lines" in out) {
    out.lines = out.lines.map((l) => ({ ...l, price_unit: 0, discount: 0, subtotal: 0, total: 0 }));
    out.invoices = out.invoices.map((i) => ({ ...i, amount_total: 0 }));
    out.payments = out.payments.map((p) => ({ ...p, amount: 0 }));
    Object.assign(out, { promo_amount: 0, payment_amount: 0 });
    if (out.report) out.report = { ...out.report, doc_amount: 0, promo_amount: 0, order_amount: 0, invoice_amount: 0, paid_amount: 0 };
  }
  return out as T;
}

/** Sales returns show sale prices, purchase returns what the goods cost. */
export function redactReturn<T extends ReturnSummary | ReturnDoc>(doc: T, perms: Perms): T {
  if (canSeePrices(perms, doc.kind)) return doc;
  const out = { ...doc, prices_hidden: true, amount_discount: 0, amount_untaxed: 0, amount_tax: 0, amount_total: 0 };
  if ("lines" in out) {
    out.lines = out.lines.map((l) => ({ ...l, price_unit: 0, discount: 0, subtotal: 0, total: 0 }));
    out.credit_notes = out.credit_notes.map((m) => ({ ...m, amount_total: 0 }));
  }
  return out as T;
}

export const redactReturnSource = (s: ReturnSource, kind: "sale" | "purchase", perms: Perms): ReturnSource =>
  canSeePrices(perms, kind) ? s : { ...s, prices_hidden: true, discount_rate: 0, lines: s.lines.map((l) => ({ ...l, price_unit: 0, discount: 0 })) };

/** The dashboard's money follows the same two permissions as the documents it sums. */
export function redactDashboard(data: DashboardData, perms: Perms): DashboardData {
  const hidden = {
    sale: !perms.has("prices.sale"), purchase: !perms.has("prices.cost"),
    predelivery: !seesAdvancePrices(perms, "delivery"), prereceipt: !seesAdvancePrices(perms, "receipt"),
  };
  const out: DashboardData = { ...data, hidden };
  if (!Object.values(hidden).includes(true)) return out;
  const keep = (kind: "sale" | "purchase", n: number) => (hidden[kind] ? 0 : n);
  if (out.orders) {
    const v = out.orders.kpis.value, sale = keep("sale", v.sale), purchase = keep("purchase", v.purchase);
    out.orders = {
      ...out.orders,
      kpis: { ...out.orders.kpis, value: { value: sale + purchase, previous: null, sale, purchase } },
      series: out.orders.series.map((s) => ({ ...s, sale: keep("sale", s.sale), purchase: keep("purchase", s.purchase) })),
      top_partners: { sale: hidden.sale ? [] : out.orders.top_partners.sale, purchase: hidden.purchase ? [] : out.orders.top_partners.purchase },
    };
  }
  const none = { value: 0, previous: 0 };
  if (out.sales && hidden.sale) out.sales = { ...out.sales, value: none };
  if (out.purchases && hidden.purchase) out.purchases = { ...out.purchases, value: none };
  if (out.customer_invoices && hidden.sale) out.customer_invoices = { ...out.customer_invoices, overdue_amount: 0 };
  if (out.vendor_invoices && hidden.purchase) out.vendor_invoices = { ...out.vendor_invoices, overdue_amount: 0 };
  if (out.predelivery && hidden.predelivery) out.predelivery = { ...out.predelivery, amount: 0 };
  if (out.prereceipt && hidden.prereceipt) out.prereceipt = { ...out.prereceipt, amount: 0 };
  return out;
}

/** Without the ledger permission a seller still learns "late" and "over the limit", never the amounts. */
export function redactStatus<T extends PartnerStatus>(p: T, perms: Perms): T {
  const over_limit = p.credit_limit > 0 && p.balance > p.credit_limit;
  if (perms.has("accounting.ledger")) return { ...p, over_limit };
  return { ...p, over_limit, hidden: true, balance: 0, overdue: 0, credit_limit: 0 };
}

export function redactProfile(p: PartnerProfile, perms: Perms): PartnerProfile {
  const side = p.kind === "customer" ? "sale" : "purchase";
  const see = canSeePrices(perms, side), ledger = perms.has("accounting.ledger");
  return {
    ...redactStatus(p, perms), prices_hidden: !see, last_payment: ledger ? p.last_payment : null,
    items: see ? p.items : p.items.map((i) => ({ ...i, last_price: 0, last_discount: 0 })),
    invoices: perms.has("invoices.view") ? p.invoices.map((i) => redactInvoice(i, perms)) : [],
    supply_orders: perms.has("orders.view") ? p.supply_orders.map((o) => redactOrder(o, perms)) : [],
    trade_orders: perms.has(side === "sale" ? "sales.view" : "purchases.view") ? p.trade_orders.map((o) => redactTrade(o, perms)) : [],
  };
}

export function redactPending(d: PendingDocument, perms: Perms): PendingDocument {
  const see = d.kind === "delivery" || d.kind === "receipt" ? seesAdvancePrices(perms, d.kind) : canSeePrices(perms, d.side);
  return see ? d : { ...d, amount_total: 0, prices_hidden: true };
}

export const redactStock = (r: StockRow, perms: Perms): StockRow => (perms.has("prices.cost") ? r : { ...r, value: 0 });

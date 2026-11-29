import "server-only";
import type { Permission } from "./permissions";
import type { LookupProduct, OrderSummary, ProductInsight, SupplyOrder, TradeOrder, TradeSummary } from "./types";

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
  }
  return out as T;
}

export function redactProducts<T extends LookupProduct>(items: T[], perms: Perms): T[] {
  const sale = perms.has("prices.sale"), cost = perms.has("prices.cost");
  if (sale && cost) return items;
  return items.map((p) => ({ ...p, sale_price: sale ? p.sale_price : 0, cost: cost ? p.cost : 0 }));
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

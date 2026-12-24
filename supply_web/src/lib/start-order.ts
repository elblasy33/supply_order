import "server-only";
import type { CurrentUser } from "./auth";
import type { SP } from "./lists";
import { odooData } from "./odoo";
import type { OrderStart } from "./order-start";
import { redactProducts } from "./prices";
import { attempt } from "./safe";
import type { OrderTemplate, PartnerStatus } from "./types";

const id = (v?: string) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : undefined; };

/** `?like=<order>` copies that order, `?partner=<id>` picks the partner (`&repeat=1`: with their last order). What cannot be read is left out. */
export async function startOrder(user: CurrentUser, source: "supply" | "trade", kind: "sale" | "purchase", sp: SP): Promise<OrderStart> {
  const like = id(sp.like), partner = id(sp.partner), opt = { extUserId: user.odooExtId };
  if (like || (partner && sp.repeat)) {
    const res = await attempt(() => odooData<OrderTemplate | null>("order_template", { source, kind, ...(like ? { order_id: like } : { partner_id: partner }) }, opt));
    if (res.ok && res.data) {
      const template = { ...res.data, lines: redactLines(res.data, user) };
      return { kind, partner: template.partner, template };
    }
  }
  if (partner) {
    const res = await attempt(() => odooData<PartnerStatus>("partner_status", { partner_id: partner, kind: kind === "sale" ? "customer" : "vendor" }, opt));
    if (res.ok) return { kind, partner: { id: res.data.id, name: res.data.name, ref: "", phone: res.data.phone } };
  }
  return { kind };
}

export const redactLines = (tpl: OrderTemplate, user: Pick<CurrentUser, "permissions">) => {
  const products = redactProducts(tpl.lines.map((l) => l.product), user.permissions);
  return tpl.lines.map((l, i) => ({ ...l, product: products[i] }));
};

import { baseUnit } from "@/lib/scan/match";
import type { LookupPartner, OrderTemplate, WarehouseRef } from "@/lib/types";
import { convertPrice } from "@/components/order-bits";
import { onlyWarehouse } from "@/components/warehouse-select";

/** What a new document opens with: a partner, or an older order to copy. */
export type OrderStart = { kind: "sale" | "purchase"; partner?: LookupPartner; template?: OrderTemplate };

export function startWarehouse(warehouses: WarehouseRef[], start?: OrderStart) {
  const same = warehouses.find((w) => w.id === start?.template?.warehouse_id);
  return same ? String(same.id) : onlyWarehouse(warehouses);
}

/** The rows of an older order, with today's prices (the partner's own ones follow from Odoo). */
export function rowsLike(tpl: OrderTemplate, kind: "sale" | "purchase") {
  return tpl.lines.map(({ product, quantity, uom_id }) => {
    const base = baseUnit(product), uom = product.uoms?.find((u) => u.id === uom_id) ?? base;
    return { key: crypto.randomUUID(), product, qty: String(quantity), price: String(convertPrice(kind === "sale" ? product.sale_price : product.cost, base, uom)), disc: "0", uom };
  });
}

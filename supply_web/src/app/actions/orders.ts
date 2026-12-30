"use server";

import { z } from "zod";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData, odooPage } from "@/lib/odoo";
import { PermissionError } from "@/lib/auth";
import type { Permission } from "@/lib/permissions";
import type { Page } from "@/lib/odoo";
import { canSeePrices, redactInsight, redactOrder, redactProducts, redactQuotes } from "@/lib/prices";
import type { LookupPartner, LookupProduct, OrderSummary, PriceQuote, ProductInsight, ScanResult, SupplyOrder } from "@/lib/types";

const key = z.string().min(8).max(80);
const id = z.number().int().positive();

const ACTION_PERMISSION: Record<string, Permission> = {
  confirm: "orders.confirm",
  cancel: "orders.cancel",
  reset_draft: "orders.cancel",
  close: "orders.close",
  reopen: "orders.close",
  prepare_transfer: "orders.prepare_transfer",
  create_sale_order: "orders.create_sale",
  create_purchase_order: "orders.create_purchase",
  create_invoice: "orders.invoice",
  create_credit_note: "orders.invoice",
};

async function readOrder(orderId: number, extId: number): Promise<SupplyOrder> {
  return odooData<SupplyOrder>("order_read", { id: orderId }, { extUserId: extId });
}

type Who = { extId: number; permissions: Set<Permission> };
/** Calls an order method and hides the prices this user may not see. */
async function orderCall(u: Who, method: string, args: Record<string, unknown>, k?: string): Promise<SupplyOrder> {
  const order = await odooData<SupplyOrder>(method, args, { extUserId: u.extId, idempotencyKey: k, drafts: !u.permissions.has("documents.approve") });
  return redactOrder(order, u.permissions);
}

/** Without the price permission the user cannot set prices either: Odoo keeps its own price. */
function stripPrices<T extends { price_unit?: number; discount?: number }>(values: T, may: boolean): T {
  if (may) return values;
  const rest = { ...values };
  delete rest.price_unit;
  delete rest.discount;
  return rest;
}

/** Item edits need a different permission before and after confirmation. */
function editPermission(order: SupplyOrder): Permission {
  return order.state === "draft" ? "orders.edit_draft" : "orders.edit_confirmed";
}

function mustEdit(order: SupplyOrder, user: { permissions: Set<Permission> }) {
  if (!user.permissions.has(editPermission(order))) {
    throw new PermissionError(
      order.state === "draft" ? "ليست لديك صلاحية تعديل الأصناف." : "ليست لديك صلاحية تعديل أمر مؤكد.",
    );
  }
}

function mustOwn(order: SupplyOrder, lineId: number) {
  if (!order.lines.some((l) => l.id === lineId)) throw new PermissionError("هذا السطر لا يتبع الأمر.");
}

// ---------------------------------------------------------------- queries
export async function searchOrders(input: {
  query?: string; state?: string[]; order_type?: string; invoice_state?: string; offset?: number; limit?: number;
}): Promise<ActionResult<Page<OrderSummary>>> {
  return guard("orders.view", async (u) => {
    const page = await odooPage<OrderSummary>("order_search", input, { extUserId: u.extId });
    return { ...page, data: page.data.map((o) => redactOrder(o, u.permissions)) };
  });
}

export async function lookup(
  kind: "product" | "partner" | "lot", query: string, role?: "customer" | "vendor",
  scope: { partnerId?: number; warehouseId?: number } = {},
): Promise<ActionResult<(LookupProduct | LookupPartner)[]>> {
  return guard(null, async (u) => {
    const rows = await odooData<(LookupProduct | LookupPartner)[]>("lookup", {
      kind, query, limit: 20, role, partner_id: scope.partnerId, warehouse_id: scope.warehouseId,
    }, { extUserId: u.extId });
    return kind === "product" ? redactProducts(rows as LookupProduct[], u.permissions) : rows;
  });
}

const quoteSchema = z.object({
  kind: z.enum(["sale", "purchase"]), partner_id: id.optional(), warehouse_id: id.optional(),
  items: z.array(z.object({ product_id: id, uom_id: id.optional(), quantity: z.number().positive() })).min(1).max(300),
});
/** What Odoo charges this partner for these items (pricelist / vendor price), and what the warehouse has free. */
export async function priceQuote(input: z.input<typeof quoteSchema>): Promise<ActionResult<PriceQuote[]>> {
  const parsed = quoteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation_error", error: "طلب غير صالح" };
  return guard(null, async (u) => redactQuotes(
    await odooData<PriceQuote[]>("price_quote", parsed.data, { extUserId: u.extId }), parsed.data.kind, u.permissions));
}

/** Cost, list price, stock, vendor prices and last purchase/sale prices of an item — what the user may see. */
export async function productInsight(productId: number, partnerId?: number): Promise<ActionResult<ProductInsight>> {
  return guard(null, async (u) => {
    if (!u.permissions.has("prices.cost") && !u.permissions.has("prices.sale")) {
      throw new PermissionError("ليست لديك صلاحية رؤية الأسعار.");
    }
    const data = await odooData<Omit<ProductInsight, "hidden">>(
      "product_insight", { product_id: productId, partner_id: partnerId }, { extUserId: u.extId });
    return redactInsight(data, u.permissions);
  });
}

// ---------------------------------------------------------------- orders
const lineValues = z.object({
  product_id: id,
  qty_requested: z.number().positive(),
  uom_id: id.optional(),
  price_unit: z.number().min(0).optional(),
  discount: z.number().min(0).max(100).optional(),
  note: z.string().max(500).optional(),
  invoice_group: z.string().max(120).optional(),
});

const createSchema = z.object({
  key,
  partner_id: id,
  order_type: z.enum(["sale", "purchase"]),
  warehouse_id: z.number({ error: "اختر المخزن." }).int().positive("اختر المخزن."),
  supply_ref: z.string().max(120).optional(),
  note: z.string().max(2000).optional(),
  with_taxes: z.boolean().optional(),
  lines: z.array(lineValues).min(1, "أضف صنفاً واحداً على الأقل."),
});

export async function createOrder(input: z.input<typeof createSchema>): Promise<ActionResult<SupplyOrder>> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "validation_error", error: parsed.error.issues[0].message };
  const { key: idem, ...body } = parsed.data;
  return guard("orders.create", (u) => {
    const may = canSeePrices(u.permissions, body.order_type);
    if (body.with_taxes && !u.permissions.has("orders.taxes")) throw new PermissionError("ليست لديك صلاحية تغيير الضرائب.");
    return orderCall(u, "order_create", { ...body, lines: body.lines.map((l) => stripPrices(l, may)) }, idem);
  }, "order.create");
}

const headerSchema = z.object({
  warehouse_id: id.optional(), ref: z.string().max(120).optional(), note: z.string().max(2000).optional(),
});
/** Warehouse, reference and notes of an order. */
export async function updateOrder(orderId: number, values: z.input<typeof headerSchema>, k: string): Promise<ActionResult<SupplyOrder>> {
  const parsed = headerSchema.safeParse(values);
  if (!parsed.success || !key.safeParse(k).success) return { ok: false, code: "validation_error", error: "بيانات غير صالحة." };
  const { ref, ...rest } = parsed.data;
  return guard(null, async (u) => {
    mustEdit(await readOrder(orderId, u.extId), u);
    return orderCall(u, "order_update", { id: orderId, values: { ...rest, ...(ref !== undefined ? { supply_ref: ref } : {}) } }, k);
  }, "order.update");
}

export async function orderFromDocument(model: "sale.order" | "purchase.order", docId: number, k: string): Promise<ActionResult<SupplyOrder>> {
  return guard("orders.from_document", (u) => orderCall(u, "order_from_document", { model, id: docId }, k));
}

export async function orderAction(orderId: number, action: string, k: string, reason?: string): Promise<ActionResult<SupplyOrder>> {
  const perm = ACTION_PERMISSION[action];
  if (!perm || !key.safeParse(k).success) return { ok: false, code: "validation_error", error: "إجراء غير معروف." };
  if (action === "reopen" && !z.string().trim().min(1).max(500).safeParse(reason).success) return { ok: false, code: "validation_error", error: "اكتب سبب إعادة الفتح." };
  return guard(perm, (u) => orderCall(u, "order_action", { id: orderId, action, ...(action === "reopen" ? { reason } : {}) }, k), `order.${action}`);
}

export async function setTaxes(orderId: number, withTaxes: boolean, k: string): Promise<ActionResult<SupplyOrder>> {
  return guard("orders.taxes", (u) => orderCall(u, "order_set_taxes", { id: orderId, with_taxes: withTaxes }, k), "order.taxes");
}

const returnSchema = z.array(z.object({ line_id: id, quantity: z.number().positive() })).min(1, "اختر كمية للإرجاع.");

export async function returnLines(orderId: number, lines: z.input<typeof returnSchema>, k: string): Promise<ActionResult<SupplyOrder>> {
  const parsed = returnSchema.safeParse(lines);
  if (!parsed.success) return { ok: false, code: "validation_error", error: parsed.error.issues[0].message };
  return guard("orders.return", async (u) => {
    const order = await readOrder(orderId, u.extId);
    for (const l of parsed.data) mustOwn(order, l.line_id);
    return orderCall(u, "order_return", { id: orderId, lines: parsed.data }, k);
  }, "order.return");
}

// ---------------------------------------------------------------- lines
export async function addLine(orderId: number, line: z.input<typeof lineValues>, reason: string, k: string): Promise<ActionResult<SupplyOrder>> {
  const parsed = lineValues.safeParse(line);
  if (!parsed.success) return { ok: false, code: "validation_error", error: parsed.error.issues[0].message };
  return guard(null, async (u) => {
    const order = await readOrder(orderId, u.extId);
    mustEdit(order, u);
    const line = stripPrices(parsed.data, canSeePrices(u.permissions, order.order_type));
    return orderCall(u, "line_add", { order_id: orderId, line, reason }, k);
  });
}

const patch = z.object({
  qty_requested: z.number().positive().optional(),
  uom_id: id.optional(),
  price_unit: z.number().min(0).optional(),
  discount: z.number().min(0).max(100).optional(),
  note: z.string().max(500).optional(),
  invoice_group: z.string().max(120).optional(),
});

export async function updateLine(
  orderId: number, lineId: number, values: z.input<typeof patch>, opts: { line_no?: number; reason?: string }, k: string,
): Promise<ActionResult<SupplyOrder>> {
  const parsed = patch.safeParse(values);
  if (!parsed.success) return { ok: false, code: "validation_error", error: parsed.error.issues[0].message };
  return guard(null, async (u) => {
    const order = await readOrder(orderId, u.extId);
    mustEdit(order, u);
    mustOwn(order, lineId);
    const values = stripPrices(parsed.data, canSeePrices(u.permissions, order.order_type));
    return orderCall(u, "line_update", { line_id: lineId, values, line_no: opts.line_no, reason: opts.reason }, k);
  });
}

export async function removeLine(orderId: number, lineId: number, reason: string, k: string): Promise<ActionResult<SupplyOrder>> {
  return guard(null, async (u) => {
    const order = await readOrder(orderId, u.extId);
    mustEdit(order, u);
    mustOwn(order, lineId);
    return orderCall(u, "line_remove", { line_id: lineId, reason }, k);
  });
}

export async function substituteLine(
  orderId: number, lineId: number, productId: number, reason: string, returnDone: boolean, k: string,
): Promise<ActionResult<SupplyOrder>> {
  return guard("orders.substitute", async (u) => {
    mustOwn(await readOrder(orderId, u.extId), lineId);
    return orderCall(u, "line_substitute", { line_id: lineId, product_id: productId, reason, return_done: returnDone }, k);
  });
}

export async function scan(orderId: number, code: string, k: string): Promise<ActionResult<ScanResult>> {
  return guard("orders.scan", async (u) => {
    const order = await readOrder(orderId, u.extId);
    if (order.state !== "draft" && !u.permissions.has("orders.edit_confirmed")) {
      throw new PermissionError("المسح على أمر مؤكد يحتاج صلاحية تعديل أمر مؤكد.");
    }
    if (order.state === "draft" && !u.permissions.has("orders.edit_draft")) {
      throw new PermissionError("ليست لديك صلاحية تعديل الأصناف.");
    }
    const res = await odooData<ScanResult>("scan", { order_id: orderId, code }, { extUserId: u.extId, idempotencyKey: k });
    return { ...res, order: redactOrder(res.order, u.permissions) };
  });
}

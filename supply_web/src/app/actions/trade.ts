"use server";

import { z } from "zod";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import { PermissionError } from "@/lib/auth";
import { canSeePrices, redactTrade } from "@/lib/prices";
import type { Permission } from "@/lib/permissions";
import type { TradeKind, TradeOrder, TradeScan } from "@/lib/types";

const kindSchema = z.enum(["sale", "purchase"]);
const id = z.number().int().positive();
const P = (kind: TradeKind, what: "view" | "edit" | "confirm" | "cancel" | "invoice" | "return") =>
  `${kind === "sale" ? "sales" : "purchases"}.${what}` as Permission;

type Who = { extId: number; permissions: Set<Permission> };
async function call(u: Who, kind: TradeKind, method: string, args: Record<string, unknown>, k?: string) {
  const order = await odooData<TradeOrder>(method, { kind, ...args }, { extUserId: u.extId, idempotencyKey: k, drafts: !u.permissions.has("documents.approve") });
  return redactTrade(order, u.permissions);
}
const bad = (error: string): ActionResult<never> => ({ ok: false, code: "validation_error", error });

const line = z.object({
  product_id: id, quantity: z.number().positive(), uom_id: id.optional(),
  price_unit: z.number().min(0).optional(), discount: z.number().min(0).max(100).optional(), note: z.string().max(500).optional(),
  lot_id: id.optional(), lot_name: z.string().max(120).optional(),
});
type LineIn = z.input<typeof line>;
function strip<T extends Partial<LineIn>>(v: T, may: boolean): T {
  if (may) return v;
  const out = { ...v };
  delete out.price_unit;
  delete out.discount;
  return out;
}

const createSchema = z.object({
  kind: kindSchema, partner_id: id, warehouse_id: z.number({ error: "اختر المخزن." }).int().positive("اختر المخزن."), with_taxes: z.boolean().optional(), partner_ref: z.string().max(120).optional(),
  note: z.string().max(2000).optional(), lines: z.array(line).min(1, "أضف صنفاً واحداً على الأقل."),
});

export async function createTrade(input: z.input<typeof createSchema>, k: string): Promise<ActionResult<TradeOrder>> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  const { kind, ...body } = parsed.data;
  return guard(P(kind, "edit"), (u) => {
    const may = canSeePrices(u.permissions, kind);
    return call(u, kind, "trade_create", { ...body, lines: body.lines.map((l) => strip(l, may)) }, k);
  }, `trade.${kind}.create`);
}

const headerSchema = z.object({ warehouse_id: id.optional(), ref: z.string().max(120).optional(), note: z.string().max(2000).optional() });
/** Warehouse, reference and notes of a quotation or order. */
export async function updateTrade(kind: TradeKind, orderId: number, values: z.input<typeof headerSchema>, k: string): Promise<ActionResult<TradeOrder>> {
  const parsed = headerSchema.safeParse(values);
  if (!parsed.success || !kindSchema.safeParse(kind).success) return bad("بيانات غير صالحة.");
  const { ref, ...rest } = parsed.data;
  return guard(P(kind, "edit"), (u) => call(u, kind, "trade_update", { id: orderId, values: { ...rest, ...(ref !== undefined ? { partner_ref: ref } : {}) } }, k), `trade.${kind}.update`);
}

export async function tradeLineAdd(kind: TradeKind, orderId: number, values: LineIn, k: string): Promise<ActionResult<TradeOrder>> {
  const parsed = line.safeParse(values);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  return guard(P(kind, "edit"), (u) => call(u, kind, "trade_line_add", { order_id: orderId, line: strip(parsed.data, canSeePrices(u.permissions, kind)) }, k));
}

const patch = line.partial().omit({ product_id: true });
export async function tradeLineUpdate(kind: TradeKind, lineId: number, values: z.input<typeof patch>, k: string): Promise<ActionResult<TradeOrder>> {
  const parsed = patch.safeParse(values);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  return guard(P(kind, "edit"), (u) => call(u, kind, "trade_line_update", { line_id: lineId, values: strip(parsed.data, canSeePrices(u.permissions, kind)) }, k));
}

export async function tradeLineRemove(kind: TradeKind, lineId: number, k: string): Promise<ActionResult<TradeOrder>> {
  return guard(P(kind, "edit"), (u) => call(u, kind, "trade_line_remove", { line_id: lineId }, k));
}

export async function tradeSetTaxes(kind: TradeKind, orderId: number, withTaxes: boolean, k: string): Promise<ActionResult<TradeOrder>> {
  return guard([P(kind, "edit"), "orders.taxes"], (u) => call(u, kind, "trade_set_taxes", { id: orderId, with_taxes: withTaxes }, k));
}

const ACTION_PERM = { confirm: "confirm", cancel: "cancel", draft: "cancel", create_invoice: "invoice" } as const;
export async function tradeAction(kind: TradeKind, orderId: number, action: keyof typeof ACTION_PERM, k: string): Promise<ActionResult<TradeOrder>> {
  if (!(action in ACTION_PERM) || !kindSchema.safeParse(kind).success) return bad("إجراء غير معروف.");
  return guard(P(kind, ACTION_PERM[action]), (u) => call(u, kind, "trade_action", { id: orderId, action }, k), `trade.${kind}.${action}`);
}

const returnSchema = z.array(z.object({ line_id: id, quantity: z.number().positive() })).min(1, "اختر كمية للإرجاع.");
export async function tradeReturn(kind: TradeKind, orderId: number, lines: z.input<typeof returnSchema>, k: string): Promise<ActionResult<TradeOrder>> {
  const parsed = returnSchema.safeParse(lines);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  return guard(P(kind, "return"), (u) => {
    if (!u.permissions.has(P(kind, "view"))) throw new PermissionError("ليست لديك صلاحية لهذا الإجراء.");
    return call(u, kind, "trade_return", { id: orderId, lines: parsed.data }, k);
  }, `trade.${kind}.return`);
}

/** One scan on a quotation: item barcode/code, lot/serial number, or a new lot number on a purchase. */
export async function tradeScan(kind: TradeKind, orderId: number, code: string, k: string): Promise<ActionResult<TradeScan>> {
  return guard(P(kind, "edit"), async (u) => {
    const res = await odooData<TradeScan>("trade_scan", { kind, order_id: orderId, code }, { extUserId: u.extId, idempotencyKey: k });
    return { ...res, order: redactTrade(res.order, u.permissions) };
  });
}

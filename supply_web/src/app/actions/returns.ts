"use server";

import { z } from "zod";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import { canSeePrices, redactReturn, redactReturnSource } from "@/lib/prices";
import { draftsOnly, type Permission } from "@/lib/permissions";
import type { ReturnDoc, ReturnInvoiceRef, ReturnKind, ReturnSource } from "@/lib/types";

const kindSchema = z.enum(["sale", "purchase"]);
const id = z.number().int().positive();
const P = (kind: ReturnKind, what: "edit" | "validate" | "cancel") => `${kind === "sale" ? "salesreturn" : "purchasereturn"}.${what}` as Permission;
const bad = (error = "طلب غير صالح"): ActionResult<never> => ({ ok: false, code: "validation_error", error });

/** The partner's posted invoices, by number or by an item they hold. */
export async function returnInvoices(kind: ReturnKind, partnerId: number, query: string): Promise<ActionResult<ReturnInvoiceRef[]>> {
  if (!kindSchema.safeParse(kind).success || !id.safeParse(partnerId).success || typeof query !== "string") return bad();
  return guard(P(kind, "edit"), async (u) => {
    const rows = await odooData<ReturnInvoiceRef[]>("return_invoices", { kind, partner_id: partnerId, query: query.trim().slice(0, 100) || undefined }, { extUserId: u.extId });
    return canSeePrices(u.permissions, kind) ? rows : rows.map((r) => ({ ...r, amount_total: 0 }));
  });
}

/** The goods of one invoice and what is left of each. */
export async function returnInvoice(kind: ReturnKind, invoiceId: number): Promise<ActionResult<ReturnSource>> {
  if (!kindSchema.safeParse(kind).success || !id.safeParse(invoiceId).success) return bad();
  return guard(P(kind, "edit"), async (u) => redactReturnSource(
    await odooData<ReturnSource>("return_invoice", { kind, invoice_id: invoiceId }, { extUserId: u.extId }), kind, u.permissions));
}

const saveSchema = z.object({
  kind: kindSchema, id: id.optional(), with_taxes: z.boolean(),
  values: z.object({
    partner_id: id, warehouse_id: id, invoice_id: id.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    reason: z.string().trim().min(1, "اكتب سبب المرتجع.").max(300),
  }),
  lines: z.array(z.object({
    id: id.optional(), invoice_line_id: id.optional(), product_id: id, quantity: z.number().positive(), qty_damaged: z.number().min(0).optional(),
    uom_id: id.optional(), price_unit: z.number().min(0).optional(), discount: z.number().min(0).max(100).optional(), lot_name: z.string().trim().max(100).optional(),
  })).min(1, "أضف صنفاً واحداً على الأقل.").max(500),
});
export type ReturnInput = z.input<typeof saveSchema>;

/** Creates a draft, or replaces the content of the draft `id`. Stock and accounts move only when it is validated. */
export async function saveReturn(input: ReturnInput, k: string): Promise<ActionResult<ReturnDoc>> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  const { kind, ...body } = parsed.data;
  return guard(P(kind, "edit"), async (u) => {
    if (!canSeePrices(u.permissions, kind)) for (const l of body.lines) { delete l.price_unit; delete l.discount; }
    return redactReturn(await odooData<ReturnDoc>("return_save", { kind, ...body }, { extUserId: u.extId, idempotencyKey: k }), u.permissions);
  }, `return.${kind}.save`);
}

const ACTION_PERM = { validate: "validate", cancel: "cancel", delete: "edit" } as const;
export type ReturnAction = keyof typeof ACTION_PERM;
const damagedSchema = z.record(z.string().regex(/^\d+$/), z.number().min(0));

/** `damaged`: {line id: quantity}, what the person validating found damaged (sales returns). */
export async function returnAction(kind: ReturnKind, docId: number, action: ReturnAction, damaged: Record<string, number> | undefined, k: string): Promise<ActionResult<{ id: number }>> {
  if (!Object.hasOwn(ACTION_PERM, action) || !kindSchema.safeParse(kind).success || !id.safeParse(docId).success || !damagedSchema.optional().safeParse(damaged).success) return bad();
  return guard(P(kind, ACTION_PERM[action]), async (u) => {
    const doc = await odooData<{ id: number }>("return_action", { kind, id: docId, action, damaged: action === "validate" ? damaged : undefined, ...draftsOnly(action, u.permissions) }, { extUserId: u.extId, idempotencyKey: k });
    return { id: doc.id };
  }, `return.${kind}.${action}`);
}

"use server";

import { z } from "zod";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import { redactAdvance } from "@/lib/prices";
import { draftsOnly, seesAdvancePrices, type Permission } from "@/lib/permissions";
import type { AdvanceDoc, AdvanceKind } from "@/lib/types";

const kindSchema = z.enum(["delivery", "receipt"]);
const id = z.number().int().positive();
const P = (kind: AdvanceKind, what: "edit" | "validate" | "cancel") => `${kind === "delivery" ? "predelivery" : "prereceipt"}.${what}` as Permission;
const bad = (error: string): ActionResult<never> => ({ ok: false, code: "validation_error", error });

const saveSchema = z.object({
  kind: kindSchema, id: id.optional(), with_taxes: z.boolean(),
  values: z.object({
    partner_id: id, warehouse_id: id, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), note: z.string().max(2000).optional(),
    payment_mode: z.enum(["deferred", "immediate"]), payment_journal_id: id.optional(), payment_amount: z.number().min(0).optional(),
    apply_promotions: z.boolean().optional(), coupon_codes: z.string().max(300).optional(),
  }),
  lines: z.array(z.object({
    id: id.optional(), product_id: id, quantity: z.number().positive(), uom_id: id.optional(),
    price_unit: z.number().min(0).optional(), discount: z.number().min(0).max(100).optional(),
  })).min(1, "أضف صنفاً واحداً على الأقل."),
});
export type AdvanceInput = z.input<typeof saveSchema>;

/** Creates a draft, or replaces the content of the draft `id`. Nothing else is made in Odoo until it is validated. */
export async function saveAdvance(input: AdvanceInput, k: string): Promise<ActionResult<AdvanceDoc>> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  const { kind, ...body } = parsed.data;
  return guard(P(kind, "edit"), async (u) => {
    if (!seesAdvancePrices(u.permissions, kind)) {
      delete body.values.payment_amount;
      for (const l of body.lines) { delete l.price_unit; delete l.discount; }
    }
    const doc = await odooData<AdvanceDoc>("advance_save", { kind, ...body }, { extUserId: u.extId, idempotencyKey: k });
    return redactAdvance(doc, u.permissions);
  }, `advance.${kind}.save`);
}

const ACTION_PERM = { validate: "validate", cancel: "cancel", draft: "cancel", delete: "edit" } as const;
export type AdvanceAction = keyof typeof ACTION_PERM;

export async function advanceAction(kind: AdvanceKind, docId: number, action: AdvanceAction, k: string): Promise<ActionResult<{ id: number }>> {
  if (!Object.hasOwn(ACTION_PERM, action) || !kindSchema.safeParse(kind).success || !id.safeParse(docId).success) return bad("إجراء غير معروف.");
  return guard(P(kind, ACTION_PERM[action]), async (u) => {
    const doc = await odooData<{ id: number }>("advance_action", { kind, id: docId, action, ...draftsOnly(action, u.permissions) }, { extUserId: u.extId, idempotencyKey: k });
    return { id: doc.id };
  }, `advance.${kind}.${action}`);
}

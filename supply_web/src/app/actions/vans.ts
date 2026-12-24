"use server";

import { z } from "zod";
import { ensureOdooUser, loadUser } from "@/lib/auth";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData, OdooError } from "@/lib/odoo";
import type { VanClose, VanRow } from "@/lib/van";

const id = z.number().int().positive();
const bad = (error: string): ActionResult<never> => ({ ok: false, code: "validation_error", error });

const vanSchema = z.object({
  name: z.string().trim().min(1, "اكتب اسم السيارة.").max(80),
  warehouse_id: z.number({ error: "اختر المخزن." }).int().positive("اختر المخزن."),
  journal_id: id.nullable(),
  /** an app user; Odoo is told who they are if it does not know them yet */
  user_id: id.nullable(),
  active: z.boolean(),
  route: z.array(z.object({ partner_id: id, days: z.string().regex(/^[0-6]{0,7}$/) })).max(1000),
});

export async function saveVan(vanId: number | null, input: z.input<typeof vanSchema>, k: string): Promise<ActionResult<VanRow>> {
  const parsed = vanSchema.safeParse(input);
  if (!parsed.success) return bad(parsed.error.issues[0].message);
  return guard("van.manage", async (u) => {
    const { user_id, ...values } = parsed.data;
    let ext: number | null = null;
    if (user_id) {
      const person = loadUser(user_id);
      if (!person?.permissions.has("van.use")) throw new OdooError("validation_error", "هذا المستخدم ليست لديه صلاحية وضع المندوب.");
      ext = await ensureOdooUser(person);
    }
    return odooData<VanRow>("van_save", { id: vanId ?? undefined, values: { ...values, ext_user_id: ext } }, { extUserId: u.extId, idempotencyKey: k });
  }, "van.save");
}

export async function acceptClose(closeId: number, journalId: number | null, k: string): Promise<ActionResult<VanClose>> {
  if (!id.safeParse(closeId).success) return bad("بيانات غير صالحة.");
  return guard("van.manage", (u) => odooData<VanClose>("van_close_accept", { id: closeId, to_journal_id: journalId ?? undefined }, { extUserId: u.extId, idempotencyKey: k }), "van.close.accept");
}

export async function rejectClose(closeId: number, k: string): Promise<ActionResult<{ id: number }>> {
  if (!id.safeParse(closeId).success) return bad("بيانات غير صالحة.");
  return guard("van.manage", (u) => odooData<{ id: number }>("van_close_reject", { id: closeId }, { extUserId: u.extId, idempotencyKey: k }), "van.close.reject");
}

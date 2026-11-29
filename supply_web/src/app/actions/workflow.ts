"use server";

import { z } from "zod";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import type { WorkflowSettings } from "@/lib/types";

const schema = z.object({
  auto_delivery: z.boolean(), auto_receipt: z.boolean(), auto_invoice: z.boolean(), auto_post_invoice: z.boolean(),
});

/** What happens on its own when an order is confirmed (stored in Odoo, applies to everyone). */
export async function saveWorkflow(values: WorkflowSettings, k: string): Promise<ActionResult<WorkflowSettings>> {
  const parsed = schema.safeParse(values);
  if (!parsed.success) return { ok: false, code: "validation_error", error: "إعدادات غير صالحة." };
  const v = parsed.data;
  // posting needs an invoice, and invoicing needs something moved automatically
  const clean = { ...v, auto_invoice: v.auto_invoice && (v.auto_delivery || v.auto_receipt) };
  clean.auto_post_invoice = clean.auto_post_invoice && clean.auto_invoice;
  return guard("settings.workflow", (u) =>
    odooData<WorkflowSettings>("workflow_settings_save", { values: clean }, { extUserId: u.extId, idempotencyKey: k }), "settings.workflow");
}

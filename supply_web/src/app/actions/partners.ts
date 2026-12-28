"use server";

import { z } from "zod";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import { PermissionError } from "@/lib/auth";
import { redactStatus } from "@/lib/prices";
import { redactLines } from "@/lib/start-order";
import type { Permission } from "@/lib/permissions";
import type { OrderTemplate, PartnerStatus } from "@/lib/types";

const id = z.number().int().positive();
const SELL: Permission[] = ["orders.create", "sales.edit", "purchases.edit", "predelivery.edit", "prereceipt.edit", "salesreturn.edit", "purchasereturn.edit", "partners.view"];
const bad = { ok: false as const, code: "validation_error", error: "طلب غير صالح" };

/** Asked whenever a partner is picked for a new document. */
export async function partnerStatus(partnerId: number, kind: "customer" | "vendor"): Promise<ActionResult<PartnerStatus>> {
  if (!id.safeParse(partnerId).success || !["customer", "vendor"].includes(kind)) return bad;
  return guard(null, async (u) => {
    if (!SELL.some((p) => u.permissions.has(p))) throw new PermissionError("ليست لديك صلاحية لهذا الإجراء.");
    return redactStatus(await odooData<PartnerStatus>("partner_status", { partner_id: partnerId, kind }, { extUserId: u.extId }), u.permissions);
  });
}

/** The partner's last order, as rows for a new one. */
export async function lastOrder(source: "supply" | "trade", kind: "sale" | "purchase", partnerId: number): Promise<ActionResult<OrderTemplate | null>> {
  if (!id.safeParse(partnerId).success || !["supply", "trade"].includes(source) || !["sale", "purchase"].includes(kind)) return bad;
  return guard(source === "supply" ? "orders.create" : kind === "sale" ? "sales.edit" : "purchases.edit", async (u) => {
    const tpl = await odooData<OrderTemplate | null>("order_template", { source, kind, partner_id: partnerId }, { extUserId: u.extId });
    return tpl && { ...tpl, lines: redactLines(tpl, u) };
  });
}

const values = z.object({ phone: z.string().trim().max(40).optional(), credit_limit: z.number().min(0, "حد الائتمان صفر أو أكثر.").max(1e11).optional() });

export async function partnerUpdate(partnerId: number, input: z.input<typeof values>, k: string): Promise<ActionResult<{ id: number; phone: string }>> {
  const parsed = values.safeParse(input);
  if (!parsed.success || !id.safeParse(partnerId).success) return { ...bad, error: parsed.error?.issues[0]?.message ?? bad.error };
  return guard(parsed.data.credit_limit === undefined ? "partners.edit" : ["partners.edit", "accounting.ledger"], async (u) => {
    const { id: pid, phone } = await odooData<{ id: number; phone: string }>("partner_update", { partner_id: partnerId, values: parsed.data }, { extUserId: u.extId, idempotencyKey: k });
    return { id: pid, phone };
  }, "partner.update");
}

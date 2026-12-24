import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { guard, type ActionResult } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import { TZ } from "@/lib/tz";

const id = z.number().int().positive();
const note = z.string().max(500).optional();
const kinds = {
  sale: z.object({
    partner_id: id, paid: z.number().min(0), note,
    lines: z.array(z.object({ product_id: id, uom_id: id, quantity: z.number().positive(), price_unit: z.number().min(0), discount: z.number().min(0).max(100) })).min(1).max(300),
  }),
  collect: z.object({ partner_id: id, amount: z.number().positive(), invoice_id: id.optional(), note }),
  visit: z.object({ partner_id: id, result: z.enum(["no_need", "closed", "later", "other"]), note }),
  count: z.object({
    id,
    lines: z.array(z.object({
      move_id: id, quantity: z.number().min(0).optional(),
      entries: z.array(z.object({ quantity: z.number().min(0), lot_name: z.string().max(120).optional() })).max(500).optional(),
    })).max(2000),
  }),
  close: z.object({ counted_cash: z.number().min(0), note: z.string().max(2000).optional(), stock: z.array(z.object({ product_id: id, counted: z.number().min(0) })).max(5000) }),
};
const envelope = z.object({ kind: z.enum(["sale", "collect", "visit", "count", "close"]), key: z.string().min(8).max(80), at: z.iso.datetime(), user: id, payload: z.unknown() });

/**
 * Where a device sends what was done on it, now or hours ago. A plain route on purpose: the address of a server action
 * changes with every release, and a phone may come back with an older version of the app.
 */
export async function POST(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) return new NextResponse(null, { status: 415 }); // a form of another site cannot send this
  const me = await getCurrentUser();
  if (!me) return new NextResponse(null, { status: 401 });
  const head = envelope.safeParse(await req.json().catch(() => null));
  if (!head.success) return new NextResponse(null, { status: 400 });
  const { kind, key, at, user } = head.data;
  if (user !== me.id) return new NextResponse(null, { status: 401 }); // done by somebody else on this device: it waits for them
  const body = kinds[kind].safeParse(head.data.payload);
  if (!body.success) return new NextResponse(null, { status: 400 });
  return NextResponse.json(await send(kind, key, at, body.data), { headers: { "cache-control": "no-store" } });
}

async function send(kind: keyof typeof kinds, key: string, at: string, data: unknown): Promise<ActionResult<unknown>> {
  if (kind === "count") {
    return guard("warehouse.process", (u) => odooData("picking_save", data as Record<string, unknown>, { extUserId: u.extId, idempotencyKey: key }), "picking.save");
  }
  return guard("van.use", (u) => {
    const opt = { extUserId: u.extId, idempotencyKey: key, tz: TZ };
    if (kind === "close") return odooData("van_close_submit", data as Record<string, unknown>, opt);
    const args = { ...(data as Record<string, unknown>), key, done_at: at };
    if (kind !== "sale") return odooData(kind === "collect" ? "van_collect" : "van_visit", args, opt);
    const { lines } = data as z.infer<typeof kinds.sale>;
    // who may not change prices gets Odoo's own, whatever the device sent
    return odooData("van_sale", { ...args, lines: u.permissions.has("van.price") ? lines : lines.map(({ product_id, uom_id, quantity }) => ({ product_id, uom_id, quantity })) }, opt);
  }, `van.${kind}`);
}

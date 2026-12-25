import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { OdooError, odooData, odooLang, odooPrint } from "@/lib/odoo";
import { canSeePrices, invoiceSide } from "@/lib/prices";
import { seesAdvancePrices } from "@/lib/permissions";
import type { Invoice, SupplyOrder } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

const KINDS = new Set(["quotation", "commercial_bill", "invoice", "advance_delivery", "advance_receipt"]);
const FORMATS = new Set(["html", "pdf", "xlsx"]);

/** Streams an Odoo document to the browser; the Odoo key never leaves the server. */
export async function GET(_req: Request, ctx: { params: Promise<{ kind: string; fmt: string; id: string }> }) {
  const { kind, fmt, id } = await ctx.params;
  const t = await getT();
  const user = await getCurrentUser();
  if (!user) return new NextResponse(t("غير مسجّل"), { status: 401 });
  const advance = kind === "advance_delivery" ? "sale" : kind === "advance_receipt" ? "purchase" : null;
  const mayPrint = advance ? user.permissions.has(advance === "sale" ? "predelivery.view" : "prereceipt.view") : user.permissions.has("orders.print") || (kind === "invoice" && user.permissions.has("invoices.view"));
  if (!mayPrint) return new NextResponse(t("ليست لديك صلاحية الطباعة"), { status: 403 });
  const rid = Number(id);
  if (!KINDS.has(kind) || !FORMATS.has(fmt) || !Number.isInteger(rid) || rid <= 0 || (advance && fmt === "xlsx")) {
    return new NextResponse(t("طلب غير صالح"), { status: 400 });
  }
  try {
    if (advance) {
      if (!seesAdvancePrices(user.permissions, advance === "sale" ? "delivery" : "receipt")) return new NextResponse(t("ليست لديك صلاحية رؤية الأسعار"), { status: 403 });
    } else if (kind === "invoice") {
      const invoice = await odooData<Invoice>("invoice_read", { id: rid }, { extUserId: user.odooExtId });
      if (!canSeePrices(user.permissions, invoiceSide(invoice.kind))) return new NextResponse(t("ليست لديك صلاحية رؤية الأسعار"), { status: 403 });
    } else {
      // quotations and commercial bills show prices: only for users who may see this order's prices
      const order = await odooData<SupplyOrder>("order_read", { id: rid }, { extUserId: user.odooExtId });
      if (!canSeePrices(user.permissions, order.order_type)) return new NextResponse(t("ليست لديك صلاحية رؤية الأسعار"), { status: 403 });
    }
    const upstream = await odooPrint(kind, fmt, rid, await odooLang());
    if (upstream.status === 404) return new NextResponse(t("المستند غير موجود"), { status: 404 });
    const headers = new Headers();
    for (const h of ["content-type", "content-disposition"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    headers.set("cache-control", "private, no-store");
    return new NextResponse(upstream.body, { status: 200, headers });
  } catch (e) {
    if (e instanceof OdooError && e.code === "not_found") return new NextResponse(t("المستند غير موجود"), { status: 404 });
    const message = e instanceof OdooError ? e.message : t("تعذّر تحميل المستند.");
    return new NextResponse(message, { status: 502 });
  }
}

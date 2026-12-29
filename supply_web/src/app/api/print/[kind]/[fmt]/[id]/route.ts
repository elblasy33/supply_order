import { NextResponse } from "next/server";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { OdooError, odooData, odooLang, odooPrint } from "@/lib/odoo";
import { canSeePrices, invoiceSide } from "@/lib/prices";
import { seesAdvancePrices } from "@/lib/permissions";
import type { Invoice, ReturnDoc, SupplyOrder } from "@/lib/types";
import type { T } from "@/lib/i18n/core";
import { getT } from "@/lib/i18n/server";

const KINDS = new Set(["quotation", "commercial_bill", "invoice", "advance_delivery", "advance_receipt", "goods_return"]);
const FORMATS = new Set(["html", "pdf", "xlsx"]);

/** "html" is the preview. It shows the PDF inside the browser: the styles, fonts and logo of Odoo's own page are on Odoo's
 * address, which the browser never reaches, and a preview must look like what is printed. */
const print = async (kind: string, fmt: string, id: number, t: T) =>
  stream(await odooPrint(kind, fmt === "html" ? "pdf" : fmt, id, await odooLang()), t, fmt === "html");

/** The return note: with prices for who may see them, without for the others. */
async function printReturn(user: CurrentUser, side: string | null, fmt: string, id: number, t: T) {
  if ((side !== "sale" && side !== "purchase") || !["html", "pdf"].includes(fmt) || !Number.isInteger(id) || id <= 0) return new NextResponse(t("طلب غير صالح"), { status: 400 });
  if (!user.permissions.has(side === "sale" ? "salesreturn.view" : "purchasereturn.view")) return new NextResponse(t("ليست لديك صلاحية الطباعة"), { status: 403 });
  try {
    await odooData<ReturnDoc>("return_read", { kind: side, id }, { extUserId: user.odooExtId }); // it is of the side asked for
    return await print(canSeePrices(user.permissions, side) ? "goods_return" : "goods_return_plain", fmt, id, t);
  } catch (e) {
    return failed(e, t);
  }
}

function stream(upstream: Response, t: T, inline = false) {
  if (upstream.status === 404) return new NextResponse(t("المستند غير موجود"), { status: 404 });
  const headers = new Headers();
  for (const h of ["content-type", "content-disposition"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, inline ? v.replace(/^attachment/, "inline") : v);
  }
  headers.set("cache-control", "private, no-store");
  return new NextResponse(upstream.body, { status: 200, headers });
}

function failed(e: unknown, t: T) {
  if (e instanceof OdooError && e.code === "not_found") return new NextResponse(t("المستند غير موجود"), { status: 404 });
  return new NextResponse(e instanceof OdooError ? e.message : t("تعذّر تحميل المستند."), { status: 502 });
}

/** Streams an Odoo document to the browser; the Odoo key never leaves the server. */
export async function GET(_req: Request, ctx: { params: Promise<{ kind: string; fmt: string; id: string }> }) {
  const { kind, fmt, id } = await ctx.params;
  const t = await getT();
  const user = await getCurrentUser();
  if (!user) return new NextResponse(t("غير مسجّل"), { status: 401 });
  const advance = kind === "advance_delivery" ? "sale" : kind === "advance_receipt" ? "purchase" : null;
  const mayPrint = advance ? user.permissions.has(advance === "sale" ? "predelivery.view" : "prereceipt.view") : user.permissions.has("orders.print") || (kind === "invoice" && user.permissions.has("invoices.view"));
  if (kind === "goods_return") return printReturn(user, new URL(_req.url).searchParams.get("side"), fmt, Number(id), t);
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
    return await print(kind, fmt, rid, t);
  } catch (e) {
    return failed(e, t);
  }
}

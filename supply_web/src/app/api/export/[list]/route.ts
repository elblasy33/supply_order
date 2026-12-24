import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { audit } from "@/lib/db";
import { getLocale, getT } from "@/lib/i18n/server";
import { isList, LISTS, loadList, type Cell } from "@/lib/lists";
import { OdooError } from "@/lib/odoo";
import { today } from "@/lib/tz";
import { workbook } from "@/lib/xlsx";

const MAX = 5000;

/** The list on screen, with the same filters, as an Excel file (at most 5000 rows). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ list: string }> }) {
  const { list } = await ctx.params;
  const t = await getT();
  const user = await getCurrentUser();
  if (!user) return new NextResponse(t("غير مسجّل"), { status: 401 });
  if (!isList(list)) return new NextResponse(t("طلب غير صالح"), { status: 400 });
  const def = LISTS[list];
  if (!user.permissions.has(def.perm)) return new NextResponse(t("ليست لديك صلاحية لهذا الإجراء."), { status: 403 });
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  try {
    const rows: Cell[][] = [];
    for (let offset = 0, total = 1; offset < total && offset < MAX; offset += 200) {
      const page = await loadList<unknown>(list, user, sp, offset, 200);
      total = page.total;
      rows.push(...page.data.map((r) => def.columns.map(([, value]) => value(r, t))));
    }
    audit(user.id, "export", { list, rows: rows.length });
    const title = t(def.title);
    const file = workbook(title, def.columns.map(([head]) => t(head)), rows, (await getLocale()) === "ar");
    return new NextResponse(new Uint8Array(file), { headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${list}-${today()}.xlsx"; filename*=UTF-8''${encodeURIComponent(`${title} ${today()}.xlsx`)}`,
      "cache-control": "private, no-store",
    } });
  } catch (e) {
    if (!(e instanceof OdooError)) console.error("export", list, e);
    return new NextResponse(e instanceof OdooError ? t(e.message) : t("تعذّر تحميل المستند."), { status: 502 });
  }
}

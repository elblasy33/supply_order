import { requirePermission } from "@/lib/auth";
import { listPage, stockView, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { InsightButton } from "@/components/order-bits";
import { Badge, Empty, ErrorBox, Num, PageHeader, formatDate } from "@/components/ui";
import type { StockRow, StockView } from "@/lib/types";
import { warehouseChoices } from "@/lib/warehouses";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("أرصدة المخزون") };
}

const HINT: Record<StockView, string> = {
  all: "الرصيد الفعلي والمتاح (غير المحجوز) لكل صنف في كل مخزن.",
  low: "المتاح لا يكفي أسبوعين بمعدل الصرف الحالي، أو نزل عن حد إعادة الطلب. الأقرب للنفاد أولاً.",
  negative: "أصناف صُرفت من مخزن لا تكفي بضاعته في أودو: غالباً استلام لم يُسجَّل أو مخزن خاطئ في الأمر.",
  slow: "أصناف موجودة ولم يُصرف منها شيء للعملاء منذ 60 يوماً.",
};

export default async function StockPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("warehouse.view");
  const sp = await searchParams;
  const [loaded, warehouses] = await Promise.all([listPage<StockRow>("stock", user, sp), warehouseChoices(user.odooExtId)]);
  const view = stockView(sp);
  const head = <PageHeader title={t("أرصدة المخزون")} subtitle={t(HINT[view])} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const { data: rows, extra } = loaded.data;
  const counts = extra?.counts as Record<StockView, number>;
  const cost = user.permissions.has("prices.cost");
  const all = warehouses.ok ? warehouses.data : [];
  const shown = sp.warehouse ? [] : all.slice(0, 4); // one column each; with one chosen the total is that warehouse
  const seeInfo = cost || user.permissions.has("prices.sale");
  const tone = (v: number) => (v < 0 ? "text-bad" : v === 0 ? "text-muted" : "");
  return (
    <>
      {head}
      <ListToolbar base="/stock" list="stock" sp={sp} dates={false} placeholder={t("ابحث بالصنف أو الكود أو الباركود…")}
        sorts={[["", view === "low" ? "الأقرب للنفاد" : "بالكود"], ["high", "الأكثر رصيداً"], ["low", "الأقل رصيداً"], ...(cost ? [["value", "الأعلى قيمة"] as const] : [])]} chips={[
          { label: "العرض", field: "view", current: view, options: ([["all", "كل الأصناف"], ["low", "نواقص"], ["negative", "رصيد سالب"], ["slow", "راكد"]] as const).map(([v, l]) => [v, `${t(l)} (${counts[v]})`] as const) },
          ...(all.length > 1 ? [{ label: "المخزن", field: "warehouse", options: [["", "كل المخازن"] as const, ...all.map((w) => [String(w.id), w.name] as const)] }] : [])]} />
      <section className="card overflow-hidden">
        {cost && <p className="border-b border-line px-5 py-3 text-sm text-muted">{t("قيمة المعروض بالتكلفة")}: <b className="text-ink"><Num v={Number(extra?.value_total ?? 0)} dec /></b></p>}
        {rows.length === 0 ? <Empty title={t("لا توجد أصناف مطابقة")} /> : (
          <div className="relative overflow-x-auto"><table className="stack w-full">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th>{shown.map((w) => <th key={w.id} className="th">{w.name}</th>)}<th className="th">{t("الرصيد")}</th><th className="th">{t("المتاح")}</th>
              <th className="th">{t("يكفي")}</th><th className="th">{t("آخر صرف")}</th>{cost && <th className="th">{t("القيمة")}</th>}{seeInfo && <th className="th w-12"><span className="sr-only">{t("إجراءات")}</span></th>}</tr></thead>
            <tbody className="divide-y divide-line">{rows.map((r) => (
              <tr key={r.id}>
                <td className="td min-w-48 font-bold">{r.name}{r.barcode && <div className="text-xs font-normal text-muted"><span className="num">{r.barcode}</span></div>}</td>
                {shown.map((w) => { const v = r.warehouses.find((x) => x.id === w.id)?.on_hand ?? 0; return <td key={w.id} className={`td ${tone(v)}`} data-l={w.name}><Num v={v} /></td>; })}
                <td className={`td font-extrabold ${tone(r.on_hand)}`} data-l={t("الرصيد")}><Num v={r.on_hand} /> <span className="text-xs font-normal text-muted">{r.uom}</span></td>
                <td className={`td ${tone(r.free)}`} data-l={t("المتاح")}><Num v={r.free} /></td>
                <td className="td" data-l={t("يكفي")}>{r.days_left === null ? <span className="text-muted">—</span> : <Badge tone={r.days_left < 14 ? "amber" : "slate"}>{t("{0} يوم", { 0: r.days_left })}</Badge>}</td>
                <td className="td text-muted" data-l={t("آخر صرف")}>{r.last_out ? formatDate(r.last_out) : "—"}</td>
                {cost && <td className="td" data-l={t("القيمة")}><Num v={r.value} dec /></td>}
                {seeInfo && <td className="td"><InsightButton compact productId={r.id} /></td>}
              </tr>))}</tbody></table></div>
        )}
      </section>
      <Pager base="/stock" sp={sp} page={loaded.page} pages={loaded.pages} />
    </>
  );
}

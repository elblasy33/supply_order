import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { listPage, seesAmounts, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { InvoiceSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { INVOICE_KIND, INVOICE_STATE, PAYMENT_STATE } from "./labels";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("الفواتير") };
}
const KINDS = [["customer", "العملاء"], ["vendor", "الموردون"]] as const;
const PAYS = [["", "الكل"], ["not_paid", "غير مدفوعة"], ["partial", "مدفوعة جزئياً"], ["paid", "مدفوعة"], ["overdue", "متأخرة السداد"]] as const;
const STATES = [["", "الكل"], ["draft", "مسودات"]] as const;

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("invoices.view");
  const sp = await searchParams;
  const kind = sp.kind === "vendor" ? "vendor" : "customer";
  const loaded = await listPage<InvoiceSummary>("invoices", user, sp);
  const head = <PageHeader title={t("الفواتير")} subtitle={t("فواتير العملاء والموردين للاطلاع فقط؛ التعديل يتم في أودو.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const res = loaded.data;
  return (
    <>
      {head}
      <ListToolbar base="/invoices" list="invoices" sp={sp} placeholder={t("ابحث برقم الفاتورة أو الشريك أو المرجع…")} amounts={seesAmounts("invoices", user, sp)} chips={[
        { label: "النوع", field: "kind", options: KINDS, current: kind }, { label: "الدفع", field: "pay", options: PAYS }, { label: "الحالة", field: "state", options: STATES }]} />
      <div className="card overflow-hidden">
        {res.data.length === 0 ? <Empty title={t("لا توجد فواتير مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="stack w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الفاتورة")}</th><th className="th">{t("الشريك")}</th><th className="th">{t("التاريخ")}</th>
              <th className="th">{t("الإجمالي")}</th><th className="th">{t("المتبقي")}</th><th className="th">{t("الحالة")}</th></tr></thead>
            <tbody className="divide-y divide-line">{res.data.map((i) => (
              <tr key={i.id} className="hover:bg-canvas/50">
                <td className="td whitespace-nowrap"><Link href={`/invoices/${i.id}`} className="font-bold text-brand-700 hover:underline">{i.name || t("مسودة")}</Link>
                  <div className="text-xs text-muted">{t(INVOICE_KIND[i.kind])}{i.supply_order && <> · {i.supply_order.name}</>}</div></td>
                <td className="td" data-l={t("الشريك")}>{i.partner.name || "—"}</td>
                <td className="td whitespace-nowrap text-muted" data-l={t("التاريخ")}>{formatDate(i.date)}</td>
                <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}>{i.prices_hidden ? "—" : <><span className="num">{money.format(i.amount_total)}</span> <span className="text-xs text-muted">{i.currency}</span></>}</td>
                <td className="td whitespace-nowrap" data-l={t("المتبقي")}>{i.prices_hidden ? "—" : <span className="num">{money.format(i.amount_residual)}</span>}</td>
                <td className="td" data-l={t("الحالة")}><div className="flex flex-wrap gap-1">
                  <Badge tone={i.state === "posted" ? "brand" : i.state === "cancel" ? "red" : "slate"}>{t(INVOICE_STATE[i.state])}</Badge>
                  {i.state === "posted" && <Badge tone={i.payment_state === "paid" ? "green" : i.payment_state === "partial" ? "amber" : "slate"}>{t(PAYMENT_STATE[i.payment_state] ?? i.payment_state)}</Badge>}
                </div></td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      <Pager base="/invoices" sp={sp} page={loaded.page} pages={loaded.pages} />
    </>
  );
}

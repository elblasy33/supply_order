import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listPage, seesAmounts, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { TradeKind, TradeSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { INVOICE_STATUS, MOVE_STATUS, TRADE, TRADE_STATE } from "./labels";

const STATES: Record<TradeKind, [string, string][]> = {
  sale: [["", "الكل"], ["draft", "عروض أسعار"], ["sale", "مؤكدة"], ["cancel", "ملغاة"]],
  purchase: [["", "الكل"], ["draft", "طلبات عروض"], ["purchase", "مؤكدة"], ["cancel", "ملغاة"]],
};

/** Server page: the list of plain sales or purchase orders. */
export async function TradeList({ kind, searchParams }: { kind: TradeKind; searchParams: Promise<SP> }) {
  const t = await getT();
  const L = TRADE[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const sp = await searchParams;
  const list = kind === "sale" ? "sales" : "purchases";
  const loaded = await listPage<TradeSummary>(list, user, sp);
  const head = <PageHeader title={t(L.title)} subtitle={t("تسير بقواعد أودو: تأكيد ثم تسليم/استلام ثم فاتورة، تلقائياً أو يدوياً حسب إعدادات سير العمل.")}
    actions={user.permissions.has(`${L.perm}.edit` as Permission) && <Link href={`${L.base}/new`} className="btn-primary"><Plus className="size-4" /> {t(L.newTitle)}</Link>} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const rows = loaded.data.data;
  return (
    <>
      {head}
      <ListToolbar base={L.base} list={list} sp={sp} placeholder={t("ابحث بالرقم أو الشريك أو المرجع أو الصنف…")} amounts={seesAmounts(list, user, sp)} chips={[
        { label: "الحالة", field: "state", options: STATES[kind] }, { label: "الفوترة", field: "invoice", options: [["", "الكل"], ["to_invoice", "جاهز للفوترة"]] }]} />
      <div className="card overflow-hidden">
        {rows.length === 0 ? <Empty title={t("لا توجد أوامر مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="stack w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الرقم")}</th><th className="th">{t(L.partner)}</th><th className="th">{t("التاريخ")}</th>
              <th className="th">{t("الحالة")}</th><th className="th">{kind === "sale" ? t("التسليم") : t("الاستلام")}</th><th className="th">{t("الفوترة")}</th><th className="th">{t("الإجمالي")}</th></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((o) => (
              <tr key={o.id} className="hover:bg-canvas/50">
                <td className="td whitespace-nowrap"><Link href={`${L.base}/${o.id}`} className="font-bold text-brand-700 hover:underline">{o.name}</Link>
                  {o.partner_ref && <div className="text-xs text-muted">{o.partner_ref}</div>}</td>
                <td className="td" data-l={t(L.partner)}>{o.partner.name}</td>
                <td className="td whitespace-nowrap text-muted" data-l={t("التاريخ")}>{formatDate(o.date_order)}</td>
                <td className="td" data-l={t("الحالة")}><Badge tone={o.state === "cancel" ? "red" : ["sale", "purchase"].includes(o.state) ? "brand" : "slate"}>{t(TRADE_STATE[o.state] ?? o.state)}</Badge></td>
                <td className="td text-sm" data-l={kind === "sale" ? t("التسليم") : t("الاستلام")}>{["sale", "purchase"].includes(o.state) ? t(MOVE_STATUS[o.move_status] ?? o.move_status) : "—"}</td>
                <td className="td text-sm" data-l={t("الفوترة")}>{t(INVOICE_STATUS[o.invoice_status] ?? o.invoice_status)}</td>
                <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}>{o.prices_hidden ? <span className="text-muted">—</span> : <><span className="num">{money.format(o.amount_total)}</span> <span className="text-xs text-muted">{o.currency}</span></>}</td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      <Pager base={L.base} sp={sp} page={loaded.page} pages={loaded.pages} />
    </>
  );
}

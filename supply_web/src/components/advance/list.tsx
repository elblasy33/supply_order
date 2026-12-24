import Link from "next/link";
import { AlertTriangle, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listPage, seesAmounts, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { AdvanceKind, AdvanceSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { ADVANCE, ADVANCE_STATE, PAYMENT_STATE } from "./labels";

export type AdvanceSP = SP;
const FILTERS: [string, string][] = [["", "الكل"], ["draft", "مسودات"], ["validated", "معتمدة"], ["cancelled", "ملغاة"], ["discrepancy", "فيها فروقات"]];

/** Server page: the pre-deliveries or the pre-receipts. */
export async function AdvanceList({ kind, searchParams }: { kind: AdvanceKind; searchParams: Promise<AdvanceSP> }) {
  const t = await getT();
  const L = ADVANCE[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const sp = await searchParams;
  const list = kind === "delivery" ? "pre-deliveries" : "pre-receipts";
  const loaded = await listPage<AdvanceSummary>(list, user, sp);
  const head = <PageHeader title={t(L.title)} subtitle={t(L.subtitle)}
    actions={user.permissions.has(`${L.perm}.edit` as Permission) && <Link href={`${L.base}/new`} className="btn-primary"><Plus className="size-4" /> {t(L.newTitle)}</Link>} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const rows = loaded.data.data;
  return (
    <>
      {head}
      <ListToolbar base={L.base} list={list} sp={sp} placeholder={t("ابحث بالرقم أو الشريك أو رقم الأمر أو الصنف…")} amounts={seesAmounts(list, user, sp)}
        chips={[{ label: "الحالة", field: "state", options: FILTERS }]} />
      <div className="card overflow-hidden">
        {rows.length === 0 ? <Empty title={t("لا توجد مستندات مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="stack w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الرقم")}</th><th className="th">{t(L.partner)}</th><th className="th">{t("التاريخ")}</th>
              <th className="th">{t("المخزن")}</th><th className="th">{t("الحالة")}</th><th className="th">{t("الدفع")}</th><th className="th">{t("الإجمالي")}</th></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((d) => (
              <tr key={d.id} className="hover:bg-canvas/50">
                <td className="td whitespace-nowrap"><Link href={`${L.base}/${d.id}`} className="font-bold text-brand-700 hover:underline">{d.name}</Link></td>
                <td className="td" data-l={t(L.partner)}>{d.partner.name}</td>
                <td className="td whitespace-nowrap text-muted" data-l={t("التاريخ")}>{formatDate(d.date)}</td>
                <td className="td text-sm" data-l={t("المخزن")}>{d.warehouse.name}</td>
                <td className="td" data-l={t("الحالة")}><span className="flex flex-wrap gap-1"><Badge tone={ADVANCE_STATE[d.state].tone}>{t(ADVANCE_STATE[d.state].label)}</Badge>
                  {d.has_discrepancy && <Badge tone="amber"><AlertTriangle className="size-3" /> {t("فروقات")}</Badge>}</span></td>
                <td className="td" data-l={t("الدفع")}>{d.state === "validated" ? <Badge tone={PAYMENT_STATE[d.payment_state].tone}>{t(PAYMENT_STATE[d.payment_state].label)}</Badge> : "—"}</td>
                <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}>{d.prices_hidden ? <span className="text-muted">—</span> : <><span className="num">{money.format(d.amount_total)}</span> <span className="text-xs text-muted">{d.currency}</span></>}</td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      <Pager base={L.base} sp={sp} page={loaded.page} pages={loaded.pages} />
    </>
  );
}

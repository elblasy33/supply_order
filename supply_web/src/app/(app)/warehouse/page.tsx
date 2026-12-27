import Link from "next/link";
import { ArrowLeftRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listPage, pickingState, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, PageHeader, formatDate } from "@/components/ui";
import { KIND } from "@/components/labels";
import { PickingStateBadge } from "@/components/picking-ui";
import { SupplyRef, TradeRef } from "@/components/picking-refs";
import type { PickingSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("المخزن") };
}
const KINDS = [["", "الكل"], ["delivery", "تسليم"], ["receipt", "استلام"], ["internal", "تحويل بين المخازن"]] as const;
const STATES = [["ready", "جاهزة للتنفيذ"], ["done", "منفّذة"], ["cancel", "ملغاة"], ["all", "الكل"]] as const;

export default async function WarehousePage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("warehouse.view");
  const sp = await searchParams;
  const loaded = await listPage<PickingSummary>("warehouse", user, sp);
  if (!loaded.ok) return <><PageHeader title={t("المخزن")} /><ErrorBox message={loaded.error} /></>;
  const res = loaded.data;
  return (
    <>
      <PageHeader title={t("المخزن")} subtitle={t("أذونات التسليم والاستلام والتحويل: عدّ ما تحرّك فعلاً ثم أكّد")}
        actions={user.permissions.has("warehouse.transfer") && <Link href="/warehouse/transfer" className="btn-primary"><ArrowLeftRight className="size-4" /> {t("تحويل بين المخازن")}</Link>} />
      <ListToolbar base="/warehouse" list="warehouse" sp={sp} placeholder={t("ابحث برقم الإذن أو أمر البيع/الشراء/التوريد أو الشريك…")} chips={[
        { label: "النوع", field: "kind", options: KINDS }, { label: "الحالة", field: "state", options: STATES, current: pickingState(sp) }]} />
      {/* phones: one card per transfer */}
      <ul className="space-y-3 md:hidden" aria-label={t("المخزن")}>
        {res.data.map((p) => (
          <li key={p.id}>
            <Link href={`/warehouse/${p.id}`} className="card block p-4 transition active:bg-canvas">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-extrabold text-brand-700">{p.name}</p>
                  <p className="truncate text-sm font-semibold">{p.kind === "internal" && p.from && p.to ? `${p.from.warehouse} ← ${p.to.warehouse}` : p.partner?.name ?? "—"}</p>
                  {p.backorder_of && <p className="text-xs text-muted">{t("متبقٍ من")} {p.backorder_of.name}</p>}
                </div>
                <PickingStateBadge state={p.state} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Badge tone={p.kind === "delivery" ? "brand" : p.kind === "internal" ? "amber" : "green"}>{t(KIND[p.kind])}</Badge>
                {(p.sale_order ?? p.purchase_order) && <Badge>{(p.sale_order ?? p.purchase_order)!.name}</Badge>}
                {p.supply_order && <Badge>{p.supply_order.name}</Badge>}
                {!p.sale_order && !p.purchase_order && !p.supply_order && p.origin && <span className="text-xs text-muted">{p.origin}</span>}
              </div>
              <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3 text-xs text-muted">
                <span><span className="num">{p.move_count}</span> {t("الأصناف")}</span>
                <span>{formatDate(p.state === "done" ? p.date_done : p.scheduled_date)}</span>
              </div>
            </Link>
          </li>
        ))}
        {res.data.length === 0 && <li className="card"><Empty title={t("لا توجد أذونات مطابقة")} hint={t("تُنشأ الأذونات من أمر التوريد بزر «تجهيز التسليم/الاستلام».")} /></li>}
      </ul>
      <div className="card hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <table className="stack w-full">
            <thead className="bg-canvas/60"><tr>
              <th className="th">{t("الإذن")}</th><th className="th">{t("النوع")}</th><th className="th">{t("الشريك")}</th><th className="th">{t("أمر البيع / الشراء")}</th><th className="th">{t("أمر التوريد")}</th>
              <th className="th">{t("الأصناف")}</th><th className="th">{t("الموعد")}</th><th className="th">{t("الحالة")}</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {res.data.map((p) => (
                <tr key={p.id} className="hover:bg-canvas/50">
                  <td className="td whitespace-nowrap"><Link href={`/warehouse/${p.id}`} className="font-bold text-brand-700 hover:underline">{p.name}</Link>
                    {p.backorder_of && <div className="text-xs text-muted">{t("متبقٍ من")} {p.backorder_of.name}</div>}</td>
                  <td className="td" data-l={t("النوع")}><Badge tone={p.kind === "delivery" ? "brand" : p.kind === "internal" ? "amber" : "green"}>{t(KIND[p.kind])}</Badge></td>
                  <td className="td" data-l={t("الشريك")}>{p.kind === "internal" && p.from && p.to ? <span className="whitespace-nowrap">{p.from.warehouse} ← {p.to.warehouse}</span> : p.partner?.name ?? "—"}</td>
                  <td className="td" data-l={t("أمر البيع / الشراء")}><TradeRef picking={p} perms={user.permissions} />{!p.sale_order && !p.purchase_order && <span className="text-muted">—</span>}</td>
                  <td className="td" data-l={t("أمر التوريد")}><SupplyRef picking={p} perms={user.permissions} />{!p.supply_order && <span className="text-xs text-muted">{(!p.sale_order && !p.purchase_order && p.origin) || "—"}</span>}</td>
                  <td className="td" data-l={t("الأصناف")}><span className="num">{p.move_count}</span></td>
                  <td className="td whitespace-nowrap text-muted" data-l={t("الموعد")}>{formatDate(p.state === "done" ? p.date_done : p.scheduled_date)}</td>
                  <td className="td" data-l={t("الحالة")}><PickingStateBadge state={p.state} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {res.data.length === 0 && <Empty title={t("لا توجد أذونات مطابقة")} hint={t("تُنشأ الأذونات من أمر التوريد بزر «تجهيز التسليم/الاستلام».")} />}
      </div>
      <Pager base="/warehouse" sp={sp} page={loaded.page} pages={loaded.pages} />
    </>
  );
}

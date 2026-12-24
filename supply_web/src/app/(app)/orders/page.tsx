import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { listPage, seesAmounts, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, Fulfillment, InvoiceBadge, PageHeader, StateBadge, TYPE, formatDate, money } from "@/components/ui";
import type { OrderSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("أوامر التوريد") };
}

const STATES = [["", "الكل"], ["draft", "مسودة"], ["confirmed", "مؤكد"], ["closed", "مغلق"], ["cancel", "ملغي"]] as const;
const TYPES = [["", "الكل"], ["sale", "توريد لعميل"], ["purchase", "شراء من مورد"]] as const;
const INVOICES = [["", "الكل"], ["to_invoice", "جاهز للفوترة"], ["invoiced", "مفوتر"], ["nothing", "لا شيء للفوترة"]] as const;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("orders.view");
  const sp = await searchParams;
  const loaded = await listPage<OrderSummary>("orders", user, sp);
  if (!loaded.ok) return <><PageHeader title={t("أوامر التوريد")} /><ErrorBox message={loaded.error} /></>;
  const res = loaded.data;
  {
    return (
      <>
        <PageHeader
          title={t("أوامر التوريد")}
          subtitle={t(`${res.total} أمر`)}
          actions={user.permissions.has("orders.create") && <Link href="/orders/new" className="btn-primary"><Plus className="size-4" />  {t("أمر توريد جديد")}</Link>}
        />
        <ListToolbar base="/orders" list="orders" sp={sp} placeholder={t("ابحث برقم الأمر أو رقم التوريد أو الشريك أو الصنف…")} amounts={seesAmounts("orders", user, sp)} chips={[
          { label: "الحالة", field: "state", options: STATES }, { label: "النوع", field: "type", options: TYPES }, { label: "الفوترة", field: "invoice", options: INVOICES }]} />
        {/* phones: one card per order */}
        <ul className="space-y-3 md:hidden" aria-label={t("أوامر التوريد")}>
          {res.data.map((o) => (
            <li key={o.id}>
              <Link href={`/orders/${o.id}`} className="card block p-4 transition active:bg-canvas">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-extrabold text-brand-700">{o.name}</p>
                    <p className="truncate text-sm font-semibold">{o.partner.name}</p>
                    {o.supply_ref && <p className="text-xs text-muted">{t("رقم التوريد")} <span className="num">{o.supply_ref}</span></p>}
                  </div>
                  <StateBadge state={o.state} />
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Badge>{t(TYPE[o.order_type])}</Badge>
                  <Fulfillment s={o.fulfillment_state} />
                  <InvoiceBadge s={o.invoice_state} />
                </div>
                <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
                  <span className="text-xs text-muted">{formatDate(o.date_order)} · <span className="num">{o.line_count}</span> {t("الأصناف")}</span>
                  {o.prices_hidden ? <span className="text-muted">—</span> : <span className="font-extrabold"><span className="num">{money.format(o.amount_total)}</span> <span className="text-xs font-semibold text-muted">{o.currency}</span></span>}
                </div>
              </Link>
            </li>
          ))}
          {res.data.length === 0 && <li className="card"><Empty title={t("لا توجد أوامر مطابقة")} hint={t("غيّر البحث أو المرشحات.")} /></li>}
        </ul>

        <div className="card hidden overflow-hidden md:block">
          <div className="overflow-x-auto">
            <table className="stack w-full">
              <thead className="bg-canvas/60"><tr>
                <th className="th">{t("الأمر")}</th><th className="th">{t("الشريك")}</th><th className="th">{t("النوع")}</th><th className="th">{t("الأصناف")}</th>
                <th className="th">{t("الحالة")}</th><th className="th">{t("التنفيذ")}</th><th className="th">{t("الفوترة")}</th><th className="th">{t("الإجمالي")}</th><th className="th">{t("التاريخ")}</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {res.data.map((o) => (
                  <tr key={o.id} className="hover:bg-canvas/50">
                    <td className="td whitespace-nowrap"><Link href={`/orders/${o.id}`} className="font-bold text-brand-700 hover:underline">{o.name}</Link>
                      {o.supply_ref && <div className="text-xs text-muted">{t("رقم التوريد")} <span className="num">{o.supply_ref}</span></div>}</td>
                    <td className="td" data-l={t("الشريك")}>{o.partner.name}</td>
                    <td className="td" data-l={t("النوع")}><Badge>{t(TYPE[o.order_type])}</Badge></td>
                    <td className="td" data-l={t("الأصناف")}><span className="num">{o.line_count}</span></td>
                    <td className="td" data-l={t("الحالة")}><StateBadge state={o.state} /></td>
                    <td className="td" data-l={t("التنفيذ")}><Fulfillment s={o.fulfillment_state} /></td>
                    <td className="td" data-l={t("الفوترة")}><InvoiceBadge s={o.invoice_state} /></td>
                    <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}>{o.prices_hidden ? <span className="text-muted">—</span> : <><span className="num">{money.format(o.amount_total)}</span> <span className="text-xs text-muted">{o.currency}</span></>}</td>
                    <td className="td whitespace-nowrap text-muted" data-l={t("التاريخ")}>{formatDate(o.date_order)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {res.data.length === 0 && <Empty title={t("لا توجد أوامر مطابقة")} hint={t("غيّر البحث أو المرشحات.")} />}
        </div>
        <Pager base="/orders" sp={sp} page={loaded.page} pages={loaded.pages} />
      </>
    );
  }
}

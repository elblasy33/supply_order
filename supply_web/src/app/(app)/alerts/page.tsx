import Link from "next/link";
import clsx from "clsx";
import { requirePermission } from "@/lib/auth";
import { odooPage } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { Badge, Empty, ErrorBox, Num, PageHeader, formatDate, money } from "@/components/ui";
import type { AutoPurchase, ExpiryAlert } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("التنبيهات") };
}

const EXPIRY_FILTERS = [["", "وصلت لتنبيه الصلاحية"], ["expired", "منتهية"], ["within_7", "خلال 7 أيام"], ["within_30", "خلال 30 يوماً"], ["within_60", "خلال 60 يوماً"]] as const;
const PURCHASE_FILTERS = [["", "الكل"], ["to_confirm", "تنتظر التأكيد"], ["to_receive", "تنتظر الاستلام"], ["late", "متأخرة"]] as const;
const PURCHASE_STATE: Record<string, string> = { draft: "مسودة", sent: "مُرسل", "to approve": "بانتظار الموافقة", purchase: "مؤكد", done: "مقفل", cancel: "ملغي" };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ tab?: string; f?: string }> }) {
  const t = await getT();
  const user = await requirePermission("alerts.view");
  const { tab = "expiry", f = "" } = await searchParams;
  const tabs = [["expiry", t("الصلاحية")], ["purchases", t("المشتريات التلقائية")]] as const;
  const filters = tab === "purchases" ? PURCHASE_FILTERS : EXPIRY_FILTERS;
  const ext = { extUserId: user.odooExtId };
  const loaded = await attempt(async () =>
    tab === "purchases"
      ? ({ kind: "purchases", res: await odooPage<AutoPurchase>("alerts", { kind: "auto_purchase", filter: f || undefined, limit: 100 }, ext) } as const)
      : ({ kind: "expiry", res: await odooPage<ExpiryAlert>("alerts", { kind: "expiry", filter: f || undefined, limit: 200 }, ext) } as const));
  let body: React.ReactNode;
  if (!loaded.ok) body = <div className="p-5"><ErrorBox message={loaded.error} /></div>;
  else if (loaded.data.kind === "purchases") body = <PurchasesTable rows={loaded.data.res.data} link={user.permissions.has("purchases.view")} seePrices={user.permissions.has("prices.cost")} orders={user.permissions.has("orders.view")} />;
  else body = <ExpiryTable rows={loaded.data.res.data} />;
  return (
    <>
      <PageHeader title={t("التنبيهات")} subtitle={t("الصلاحية والمشتريات التي أنشأها النظام تلقائياً")} />
      <div className="mb-4 flex flex-wrap gap-2 border-b border-line">
        {tabs.map(([v, text]) => (
          <Link key={v} href={`/alerts?tab=${v}`} className={clsx("-mb-px border-b-2 px-4 py-2.5 text-sm font-bold", tab === v ? "border-brand-500 text-brand-700" : "border-transparent text-muted hover:text-ink")}>{t(text)}</Link>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {filters.map(([v, text]) => (
          <Link key={v} href={`/alerts?tab=${tab}${v ? `&f=${v}` : ""}`}
            className={clsx("chip", f === v ? "border-brand-fill bg-brand-fill text-white" : "border-line bg-surface hover:border-brand-200")}>{t(text)}</Link>
        ))}
      </div>
      <div className="card overflow-x-auto">{body}</div>
    </>
  );
}

async function PurchasesTable({ rows, link, seePrices, orders }: { rows: AutoPurchase[]; link: boolean; seePrices: boolean; orders: boolean }) {
  const t = await getT();
  if (rows.length === 0) return <Empty title={t("لا مشتريات تلقائية مطابقة")} />;
  return (
    <table className="stack w-full"><thead className="bg-canvas/60"><tr>
      <th className="th">{t("أمر الشراء")}</th><th className="th">{t("المورد")}</th><th className="th">{t("المصدر")}</th><th className="th">{t("الحالة")}</th><th className="th">{t("الاستلام المتوقع")}</th><th className="th">{t("الإجمالي")}</th><th className="th">{t("أمر التوريد")}</th>
    </tr></thead><tbody className="divide-y divide-line">
      {rows.map((p) => (
        <tr key={p.id} className="hover:bg-canvas/50">
          <td className="td font-bold">{link ? <Link className="text-brand-700 hover:underline" href={`/purchases/${p.id}`}>{p.name}</Link> : p.name} {p.is_late && <Badge tone="red">{t("متأخر")}</Badge>}</td>
          <td className="td" data-l={t("المورد")}>{p.partner.name}</td>
          <td className="td" data-l={t("المصدر")}><Badge>{p.auto_source === "mto" ? t("عند الطلب") : t("قاعدة إعادة الطلب")}</Badge></td>
          <td className="td" data-l={t("الحالة")}>{t(PURCHASE_STATE[p.state] ?? p.state)}</td>
          <td className="td text-muted" data-l={t("الاستلام المتوقع")}>{formatDate(p.date_planned)}</td>
          <td className="td font-semibold" data-l={t("الإجمالي")}>{seePrices ? <><span className="num">{money.format(p.amount_total)}</span> <span className="text-xs text-muted">{p.currency}</span></> : "—"}</td>
          <td className="td" data-l={t("أمر التوريد")}>{p.supply_order && !orders ? p.supply_order.name : p.supply_order ? <Link className="font-semibold text-brand-700 hover:underline" href={`/orders/${p.supply_order.id}`}>{p.supply_order.name}</Link> : "—"}</td>
        </tr>
      ))}
    </tbody></table>
  );
}

async function ExpiryTable({ rows }: { rows: ExpiryAlert[] }) {
  const t = await getT();
  if (rows.length === 0) return <Empty title={t("لا تشغيلات تنبّه صلاحيتها")} hint={t("كل التشغيلات سليمة ضمن هذا المرشح.")} />;
  return (
    <table className="stack w-full"><thead className="bg-canvas/60"><tr>
      <th className="th">{t("التشغيلة")}</th><th className="th">{t("الصنف")}</th><th className="th">{t("الكمية")}</th><th className="th">{t("تاريخ التنبيه")}</th><th className="th">{t("تاريخ الانتهاء")}</th><th className="th">{t("المتبقي")}</th>
    </tr></thead><tbody className="divide-y divide-line">
      {rows.map((l) => (
        <tr key={l.id} className="hover:bg-canvas/50">
          <td className="td font-bold"><span className="num">{l.name}</span></td>
          <td className="td" data-l={t("الصنف")}>{l.product.name}</td>
          <td className="td" data-l={t("الكمية")}><Num v={l.qty} /></td>
          <td className="td text-muted" data-l={t("تاريخ التنبيه")}>{formatDate(l.alert_date)}</td>
          <td className="td" data-l={t("تاريخ الانتهاء")}>{formatDate(l.expiration_date)}</td>
          <td className="td" data-l={t("المتبقي")}>{l.expiry_state === "expired" ? <Badge tone="red">{t("منتهية منذ")} <span className="num">{Math.abs(l.days_to_expiry)}</span>  {t("يوم")}</Badge>
            : <Badge tone={l.days_to_expiry <= 7 ? "red" : "amber"}>{t("باقي")} <span className="num">{l.days_to_expiry}</span>  {t("يوم")}</Badge>}</td>
        </tr>
      ))}
    </tbody></table>
  );
}

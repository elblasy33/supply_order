import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, ClipboardList, FileText, History, ShoppingBag } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { redactProfile } from "@/lib/prices";
import { WhatsAppButton } from "@/components/whatsapp";
import { Badge, Empty, ErrorBox, Num, PageHeader, formatDate, money } from "@/components/ui";
import { TRADE, TRADE_STATE } from "@/components/trade/labels";
import type { PartnerProfile } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { PAYMENT_STATE } from "../../../invoices/labels";
import { EditPartner } from "./edit";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("ملف العميل") };
}

export default async function PartnerPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const t = await getT();
  const user = await requirePermission("partners.view");
  const can = user.permissions;
  const { kind, id } = await params;
  if ((kind !== "customer" && kind !== "vendor") || !/^\d+$/.test(id)) notFound();
  const customer = kind === "customer";
  const loaded = await attempt(() => odooData<PartnerProfile>("partner_profile", { partner_id: Number(id), kind }, { extUserId: user.odooExtId }));
  const back = <Link href={`/partners${customer ? "" : "?kind=vendor"}`} className="tap mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t("العملاء والموردون")}</Link>;
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <>{back}<PageHeader title={t("ملف العميل")} /><ErrorBox message={loaded.error} /></>;
  }
  const p = redactProfile(loaded.data, can);
  const L = TRADE[customer ? "sale" : "purchase"];
  const type = customer ? "" : "&kind=purchase";
  const room = p.credit_limit > 0 ? Math.max(0, p.credit_limit - p.balance) : null;
  const stat = (label: string, value: React.ReactNode, note?: React.ReactNode, tone = "") => <div className="card p-4"><p className="text-xs font-bold text-muted">{label}</p><p className={`mt-1 text-xl font-extrabold ${tone}`}>{value}</p>{note && <p className="mt-1 text-xs text-muted">{note}</p>}</div>;
  const orders = [
    ...p.supply_orders.map((o) => ({ key: `s${o.id}`, href: `/orders/${o.id}`, name: o.name, date: o.date_order, state: t({ draft: "مسودة", confirmed: "مؤكد", closed: "مغلق", cancel: "ملغي" }[o.state]), total: o.prices_hidden ? null : o.amount_total, currency: o.currency })),
    ...p.trade_orders.map((o) => ({ key: `t${o.id}`, href: `${L.base}/${o.id}`, name: o.name, date: o.date_order, state: t(TRADE_STATE[o.state] ?? o.state), total: o.prices_hidden ? null : o.amount_total, currency: o.currency })),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, 8);
  const message = [t("السلام عليكم {0}،", { 0: p.name }), !p.hidden && customer && p.balance > 0.005 ? t("رصيد حسابكم لدينا {0} {1}.", { 0: money.format(p.balance), 1: p.currency }) : "",
    !p.hidden && customer && p.overdue > 0 ? t("منه {0} مستحق السداد.", { 0: money.format(p.overdue) }) : ""].filter(Boolean).join("\n");
  return (
    <>
      {back}
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{p.name}{p.overdue_days > 0 && <Badge tone="amber">{t("متأخر {0} يوم", { 0: p.overdue_days })}</Badge>}{p.over_limit && <Badge tone="red">{t("تجاوز الحد")}</Badge>}</span>}
        subtitle={<span className="flex flex-wrap gap-x-3">{[p.ref, p.phone, p.vat].filter(Boolean).map((v) => <span key={v} className="num">{v}</span>)}{[p.email, p.address].filter(Boolean).map((v) => <span key={v}>{v}</span>)}{!p.phone && <span>{t("لا يوجد رقم هاتف مسجّل")}</span>}</span>}
        actions={<>
          <WhatsAppButton partnerId={p.id} phone={p.phone} text={message} />
          {can.has("partners.edit") && <EditPartner id={p.id} phone={p.phone} limit={customer && can.has("accounting.ledger") ? p.credit_limit : null} />}
          {can.has("accounting.ledger") && <Link className="btn-secondary" href={`/accounting/balances/${kind}/${p.id}`}><FileText className="size-4" /> {t("كشف الحساب")}</Link>}
          {can.has("orders.create") && <Link className="btn-secondary" href={`/orders/new?partner=${p.id}${type}`}><ClipboardList className="size-4" /> {t("أمر توريد جديد")}</Link>}
          {can.has(customer ? "sales.edit" : "purchases.edit") && <Link className="btn-secondary" href={`${L.base}/new?partner=${p.id}`}><ShoppingBag className="size-4" /> {t(L.newTitle)}</Link>}
          {p.supply_orders.length > 0 && can.has("orders.create") ? <Link className="btn-primary" href={`/orders/new?partner=${p.id}&repeat=1${type}`}><History className="size-4" /> {t("كرّر آخر طلب")}</Link>
            : p.trade_orders.length > 0 && can.has(customer ? "sales.edit" : "purchases.edit") && <Link className="btn-primary" href={`${L.base}/new?partner=${p.id}&repeat=1`}><History className="size-4" /> {t("كرّر آخر طلب")}</Link>}
        </>} />
      <div className="space-y-5">
        {!p.hidden && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stat(customer ? t("الرصيد المستحق لنا") : t("الرصيد المستحق علينا"), <><Num v={p.balance} dec /> <span className="text-xs font-semibold text-muted">{p.currency}</span></>)}
          {stat(t("متأخر السداد"), <Num v={p.overdue} dec />, p.oldest_due && t("أقدمها استحق في {0}", { 0: formatDate(p.oldest_due) }), p.overdue > 0 ? "text-warn" : "")}
          {customer && stat(t("حد الائتمان"), p.credit_limit ? <Num v={p.credit_limit} dec /> : t("بلا حد"), room !== null && `${t("المتاح منه")} ${money.format(room)}`, p.over_limit ? "text-bad" : "")}
          {stat(t("آخر دفعة"), p.last_payment ? <Num v={p.last_payment.amount} dec /> : "—", p.last_payment && formatDate(p.last_payment.date))}
        </div>}
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-4 font-extrabold">{t("ما يطلبه وآخر سعر")} <span className="text-sm font-semibold text-muted">{t("خلال سنة")}</span></h2>
          {p.items.length === 0 ? <Empty title={t("لا توجد طلبات مؤكدة بعد")} /> : (
            <div className="overflow-x-auto"><table className="stack w-full">
              <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th">{t("عدد مرات الطلب")}</th><th className="th">{t("إجمالي الكمية")}</th>{!p.prices_hidden && <th className="th">{t("آخر سعر")}</th>}<th className="th">{t("آخر مرة")}</th></tr></thead>
              <tbody className="divide-y divide-line">{p.items.map((i) => (
                <tr key={i.product.id}><td className="td font-bold">{i.product.name}</td><td className="td" data-l={t("عدد مرات الطلب")}><Num v={i.orders} /></td>
                  <td className="td" data-l={t("إجمالي الكمية")}><Num v={i.quantity} /> <span className="text-xs text-muted">{i.uom}</span></td>
                  {!p.prices_hidden && <td className="td font-semibold" data-l={t("آخر سعر")}><span className="num">{money.format(i.last_price)}</span>{i.last_discount > 0 && <span className="text-xs text-muted"> −{i.last_discount}%</span>} <span className="text-xs text-muted">/ {i.last_uom}</span></td>}
                  <td className="td text-muted" data-l={t("آخر مرة")}>{formatDate(i.last_date)}</td></tr>))}</tbody></table></div>)}
        </section>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <DocList title={t("آخر الطلبات")} empty={t("لا توجد طلبات")} rows={orders} />
          {can.has("invoices.view") && <DocList title={t("آخر الفواتير")} empty={t("لا توجد فواتير")} rows={p.invoices.map((i) => ({ key: `i${i.id}`, href: `/invoices/${i.id}`, name: i.name, date: i.date, state: t(PAYMENT_STATE[i.payment_state] ?? i.payment_state), total: i.prices_hidden ? null : i.amount_total, currency: i.currency }))} />}
        </div>
      </div>
    </>
  );
}

function DocList({ title, rows, empty }: { title: string; empty: string; rows: { key: string; href: string; name: string; date: string | null; state: string; total: number | null; currency: string }[] }) {
  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-line px-5 py-4 font-extrabold">{title}</h2>
      {rows.length === 0 ? <Empty title={empty} /> : <ul className="divide-y divide-line">{rows.map((r) => (
        <li key={r.key}><Link href={r.href} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-canvas/60">
          <span><b className="text-brand-700">{r.name}</b><span className="block text-xs text-muted">{formatDate(r.date)} · {r.state}</span></span>
          {r.total !== null && <span className="whitespace-nowrap font-semibold"><span className="num">{money.format(r.total)}</span> <span className="text-xs text-muted">{r.currency}</span></span>}
        </Link></li>))}</ul>}
    </section>
  );
}

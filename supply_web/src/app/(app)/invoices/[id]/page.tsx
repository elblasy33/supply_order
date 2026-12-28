import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, FileDown, Printer, Undo2 } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { Badge, ErrorBox, PageHeader, formatDate, money, Num } from "@/components/ui";
import type { Invoice } from "@/lib/types";
import { invoiceSide, redactInvoice } from "@/lib/prices";
import { getT } from "@/lib/i18n/server";
import { PartnerLink } from "@/components/partner-link";
import { WhatsAppButton } from "@/components/whatsapp";
import { PayButton } from "./pay";
import { INVOICE_KIND, INVOICE_STATE, PAYMENT_STATE } from "../labels";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("فاتورة") };
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getT();
  const user = await requirePermission("invoices.view");
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const loaded = await attempt(() => odooData<Invoice>("invoice_read", { id }, { extUserId: user.odooExtId }));
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <><PageHeader title={t("فاتورة")} /><ErrorBox message={loaded.error} /></>;
  }
  const inv = redactInvoice(loaded.data, user.permissions);
  const sale = invoiceSide(inv.kind) === "sale";
  const payable = inv.state === "posted" && inv.amount_residual > 0 && ["invoice", "vendor_bill"].includes(inv.kind) && user.permissions.has(sale ? "cash.receive" : "cash.pay");
  const phone = inv.partner_phone ?? "";
  const message = [t("السلام عليكم {0}،", { 0: inv.partner.name }), t("فاتورة {0} بتاريخ {1} بإجمالي {2} {3}.", { 0: inv.name, 1: formatDate(inv.date), 2: money.format(inv.amount_total), 3: inv.currency }),
    inv.amount_residual > 0 ? t("المتبقي {0} {1}{2}.", { 0: money.format(inv.amount_residual), 1: inv.currency, 2: inv.due ? ` — ${t("الاستحقاق")} ${formatDate(inv.due)}` : "" }) : t("مدفوعة بالكامل، شكراً لكم.")].join("\n");
  const row = (label: string, value: React.ReactNode, strong = false) => (
    <div className={strong ? "flex justify-between border-t border-line pt-2 text-base" : "flex justify-between"}>
      <dt className={strong ? "font-bold" : "text-muted"}>{label}</dt><dd className={strong ? "font-extrabold" : "font-semibold"}>{value}</dd></div>
  );
  return (
    <>
      <Link href="/invoices" className="tap mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t("الفواتير")}</Link>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{inv.name || t("مسودة")}
          <Badge tone={inv.state === "posted" ? "brand" : "slate"}>{t(INVOICE_STATE[inv.state])}</Badge>
          {inv.state === "posted" && <Badge tone={inv.payment_state === "paid" ? "green" : "amber"}>{t(PAYMENT_STATE[inv.payment_state] ?? inv.payment_state)}</Badge>}</span>}
        subtitle={<span className="flex flex-wrap gap-x-3"><PartnerLink partner={inv.partner} kind={sale ? "customer" : "vendor"} /><span>{t(INVOICE_KIND[inv.kind])}</span>
          {inv.date && <span>{formatDate(inv.date)}</span>}{inv.due && <span>{t("الاستحقاق")} {formatDate(inv.due)}</span>}</span>}
        actions={!inv.prices_hidden && <>
          {inv.state === "posted" && ["invoice", "vendor_bill"].includes(inv.kind) && user.permissions.has(sale ? "salesreturn.edit" : "purchasereturn.edit") && (
            <Link className="btn-secondary" href={`/${sale ? "sales" : "purchase"}-returns/new?invoice=${inv.id}`}><Undo2 className="size-4" /> {t("مرتجع من الفاتورة")}</Link>)}
          {payable && <PayButton id={inv.id} left={inv.amount_residual} currency={inv.currency} sale={sale} />}
          {inv.state === "posted" && sale && <WhatsAppButton partnerId={inv.partner.id} phone={phone} text={message} pdf={{ url: `/api/print/invoice/pdf/${inv.id}`, name: `${inv.name.replace(/[^\w-]+/g, "-")}.pdf` }} />}
          <a className="btn-secondary" target="_blank" rel="noreferrer" href={`/api/print/invoice/html/${inv.id}`}><Printer className="size-4" /> {t("معاينة")}</a>
          <a className="btn-secondary" href={`/api/print/invoice/pdf/${inv.id}`}><FileDown className="size-4" /> PDF</a>
        </>}
      />
      <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="card overflow-hidden">
          <div className="overflow-x-auto"><table className="stack w-full min-w-[40rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th">{t("الكمية")}</th>{!inv.prices_hidden && <th className="th">{t("السعر")}</th>}
              <th className="th">{t("الضرائب")}</th>{!inv.prices_hidden && <th className="th">{t("الإجمالي")}</th>}</tr></thead>
            <tbody className="divide-y divide-line">{inv.lines.map((l) => (
              <tr key={l.id}>
                <td className="td"><p className="font-bold">{l.product?.name ?? l.label}</p>{l.product && l.label && l.label !== l.product.name && <p className="text-xs text-muted">{l.label}</p>}</td>
                <td className="td whitespace-nowrap" data-l={t("الكمية")}><Num v={l.quantity} /> <span className="text-xs text-muted">{l.uom}</span></td>
                {!inv.prices_hidden && <td className="td whitespace-nowrap" data-l={t("السعر")}><span className="num">{money.format(l.price_unit)}</span>{l.discount > 0 && <span className="text-xs text-muted"> −{l.discount}%</span>}</td>}
                <td className="td text-xs text-muted" data-l={t("الضرائب")}>{l.taxes.join("، ") || "—"}</td>
                {!inv.prices_hidden && <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}><span className="num">{money.format(l.subtotal)}</span></td>}
              </tr>))}</tbody></table></div>
        </section>
        <aside className="card h-fit p-5">
          <dl className="space-y-2 text-sm">
            {inv.prices_hidden ? <p className="text-muted">{t("الأسعار مخفية حسب صلاحياتك.")}</p> : <>
            {row(t("قبل الضريبة"), <span className="num">{money.format(inv.amount_untaxed)}</span>)}
            {row(t("الضريبة"), <span className="num">{money.format(inv.amount_tax)}</span>)}
            {row(t("الإجمالي"), <><span className="num">{money.format(inv.amount_total)}</span> <span className="text-xs text-muted">{inv.currency}</span></>, true)}
            {row(t("المتبقي"), <span className="num">{money.format(inv.amount_residual)}</span>)}
            </>}
          </dl>
          {inv.supply_order && user.permissions.has("orders.view") && <p className="mt-4 text-sm">{t("أمر التوريد:")} <Link className="tap font-bold text-brand-700 hover:underline" href={`/orders/${inv.supply_order.id}`}>{inv.supply_order.name}</Link></p>}
          {inv.ref && <p className="mt-2 text-sm text-muted">{t("المرجع:")} {inv.ref}</p>}
          {inv.narration && <p className="mt-3 whitespace-pre-line rounded-lg bg-canvas p-3 text-sm leading-6">{inv.narration.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").trim()}</p>}
        </aside>
      </div>
    </>
  );
}

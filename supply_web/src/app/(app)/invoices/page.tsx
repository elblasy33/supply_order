import Link from "next/link";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooPage } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { InvoiceSummary } from "@/lib/types";
import { redactInvoice } from "@/lib/prices";
import { getT } from "@/lib/i18n/server";
import { INVOICE_KIND, INVOICE_STATE, PAYMENT_STATE } from "./labels";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("الفواتير") };
}
const PAGE = 25;
type SP = { q?: string; kind?: string; pay?: string; page?: string };
const KINDS = [["customer", "العملاء"], ["vendor", "الموردون"]] as const;
const PAYS = [["", "الكل"], ["not_paid", "غير مدفوعة"], ["partial", "مدفوعة جزئياً"], ["paid", "مدفوعة"]] as const;

function href(sp: SP, patch: Partial<SP>) {
  const merged = { ...sp, page: undefined, ...patch };
  const qs = new URLSearchParams(Object.entries(merged).filter(([, v]) => v) as [string, string][]);
  return `/invoices${qs.size ? `?${qs}` : ""}`;
}

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("invoices.view");
  const sp = await searchParams;
  const kind = sp.kind === "vendor" ? "vendor" : "customer";
  const page = Math.max(1, Number(sp.page) || 1);
  const loaded = await attempt(() => odooPage<InvoiceSummary>("invoice_search", {
    kind, query: sp.q || undefined, payment_state: sp.pay || undefined, state: ["posted", "draft"],
    offset: (page - 1) * PAGE, limit: PAGE,
  }, { extUserId: user.odooExtId }));
  const head = <PageHeader title={t("الفواتير")} subtitle={t("فواتير العملاء والموردين للاطلاع فقط؛ التعديل يتم في أودو.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const res = { ...loaded.data, data: loaded.data.data.map((i) => redactInvoice(i, user.permissions)) };
  const pages = Math.max(1, Math.ceil(res.total / PAGE));
  const chip = (field: keyof SP, v: string, text: string, current: string) => (
    <Link key={v} href={href(sp, { [field]: v })} aria-current={current === v ? "true" : undefined}
      className={clsx("chip", current === v ? "border-brand-500 bg-brand-500 text-white" : "border-line bg-surface hover:border-brand-200")}>{t(text)}</Link>
  );
  return (
    <>
      {head}
      <div className="card mb-4 space-y-3 p-4">
        <form action="/invoices" className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={sp.q} className="input ps-9" placeholder={t("ابحث برقم الفاتورة أو الشريك أو المرجع…")} aria-label={t("بحث")} />
          <input type="hidden" name="kind" value={kind} />
          {sp.pay && <input type="hidden" name="pay" value={sp.pay} />}
        </form>
        <div className="flex flex-wrap items-center gap-1.5"><span className="me-1 text-xs font-bold text-muted">{t("النوع")}</span>{KINDS.map(([v, x]) => chip("kind", v, x, kind))}</div>
        <div className="flex flex-wrap items-center gap-1.5"><span className="me-1 text-xs font-bold text-muted">{t("الدفع")}</span>{PAYS.map(([v, x]) => chip("pay", v, x, sp.pay ?? ""))}</div>
      </div>
      <div className="card overflow-hidden">
        {res.data.length === 0 ? <Empty title={t("لا توجد فواتير مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الفاتورة")}</th><th className="th">{t("الشريك")}</th><th className="th">{t("التاريخ")}</th>
              <th className="th">{t("الإجمالي")}</th><th className="th">{t("المتبقي")}</th><th className="th">{t("الحالة")}</th></tr></thead>
            <tbody className="divide-y divide-line">{res.data.map((i) => (
              <tr key={i.id} className="hover:bg-canvas/50">
                <td className="td whitespace-nowrap"><Link href={`/invoices/${i.id}`} className="font-bold text-brand-700 hover:underline">{i.name || t("مسودة")}</Link>
                  <div className="text-xs text-muted">{t(INVOICE_KIND[i.kind])}{i.supply_order && <> · {i.supply_order.name}</>}</div></td>
                <td className="td">{i.partner.name}</td>
                <td className="td whitespace-nowrap text-muted">{formatDate(i.date)}</td>
                <td className="td whitespace-nowrap font-semibold">{i.prices_hidden ? "—" : <><span className="num">{money.format(i.amount_total)}</span> <span className="text-xs text-muted">{i.currency}</span></>}</td>
                <td className="td whitespace-nowrap">{i.prices_hidden ? "—" : <span className="num">{money.format(i.amount_residual)}</span>}</td>
                <td className="td"><div className="flex flex-wrap gap-1">
                  <Badge tone={i.state === "posted" ? "brand" : i.state === "cancel" ? "red" : "slate"}>{t(INVOICE_STATE[i.state])}</Badge>
                  {i.state === "posted" && <Badge tone={i.payment_state === "paid" ? "green" : i.payment_state === "partial" ? "amber" : "slate"}>{t(PAYMENT_STATE[i.payment_state] ?? i.payment_state)}</Badge>}
                </div></td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      {pages > 1 && (
        <nav className="mt-3 flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-sm" aria-label={t("الصفحات")}>
          {page > 1 ? <Link className="btn-secondary" href={href(sp, { page: String(page - 1) })}><ChevronRight className="size-4 ltr:rotate-180" /> {t("السابق")}</Link> : <span />}
          <span className="text-muted">{t("صفحة")} <span className="num">{page}</span> {t("من")} <span className="num">{pages}</span></span>
          {page < pages ? <Link className="btn-secondary" href={href(sp, { page: String(page + 1) })}>{t("التالي")} <ChevronLeft className="size-4 ltr:rotate-180" /></Link> : <span />}
        </nav>
      )}
    </>
  );
}

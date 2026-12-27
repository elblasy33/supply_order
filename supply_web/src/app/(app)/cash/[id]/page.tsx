import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { PrintButton } from "@/components/print-button";
import { WhatsAppButton } from "@/components/whatsapp";
import { CASH_KIND } from "@/components/labels";
import { ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { CashReceipt } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("إيصال") };
}

/** The receipt of one voucher: made to be printed on any paper, or sent. */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getT();
  const user = await requireUser();
  const p = user.permissions;
  if (!p.has("cash.view") && !p.has("cash.receive") && !p.has("cash.pay") && !p.has("owners.view")) redirect("/forbidden");
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const loaded = await attempt(() => odooData<CashReceipt>("cash_read", { id: Number(id) }, { extUserId: user.odooExtId }));
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <><PageHeader title={t("إيصال")} /><ErrorBox message={loaded.error} /></>;
  }
  const r = loaded.data;
  const owner = r.kind === "owner", moneyIn = r.direction === "inbound";
  const title = r.kind === "receipt" ? t("إيصال قبض") : r.kind === "payment" ? t("إيصال صرف") : owner ? (moneyIn ? t("إيداع من شريك") : t("سحب شريك")) : t(CASH_KIND[r.kind]);
  const seeBalance = p.has(owner ? "owners.view" : "accounting.ledger") && r.balance !== null;
  const customer = r.partner_kind === "customer";
  const row = (label: string, value: React.ReactNode) => <div className="flex justify-between gap-4 border-b border-dashed border-line py-2"><dt className="shrink-0 text-muted">{label}</dt><dd className="text-end font-semibold">{value}</dd></div>;
  const message = r.partner && [
    `${title} ${r.name}`, (owner ? moneyIn : r.kind === "receipt") ? t("استلمنا منكم {0} {1} بتاريخ {2}.", { 0: money.format(r.amount), 1: r.currency, 2: formatDate(r.date) }) : t("سددنا لكم {0} {1} بتاريخ {2}.", { 0: money.format(r.amount), 1: r.currency, 2: formatDate(r.date) }),
    ...r.invoices.map((i) => t("الفاتورة {0}: المتبقي {1}", { 0: i.name, 1: money.format(i.amount_residual) })), t("شكراً لكم — {0}", { 0: r.company.name }),
  ].join("\n");
  return (
    <>
      <div className="no-print mx-auto mb-4 flex max-w-xl flex-wrap items-center justify-between gap-2">
        {p.has("cash.view") ? <Link href="/cash" className="tap inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t("الخزائن والنقدية")}</Link> : p.has("owners.view") ? <Link href="/owners" className="tap inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t("حسابات الشركاء")}</Link> : <span />}
        <div className="flex flex-wrap gap-2">
          {r.partner && message && <WhatsAppButton partnerId={r.partner.id} phone={r.phone} text={message} />}
          <PrintButton label={t("طباعة الإيصال")} />
        </div>
      </div>
      <article className="card receipt mx-auto max-w-xl p-6">
        <header className="border-b-2 border-ink pb-4 text-center">
          <p className="text-lg font-extrabold">{r.company.name}</p>
          {(r.company.address || r.company.phone) && <p className="text-xs text-muted">{[r.company.address, r.company.phone].filter(Boolean).join(" · ")}</p>}
          <h1 className="mt-3 text-xl font-black">{title}</h1>
          <p className="num text-sm font-semibold">{r.name}</p>
        </header>
        <p className="py-5 text-center"><span className="num text-3xl font-black">{money.format(r.amount)}</span> <span className="font-semibold text-muted">{r.currency}</span>
          <span className="mt-1 block text-sm text-muted">{r.amount_text}</span></p>
        <dl className="text-sm">
          {row(t("التاريخ"), <span className="num">{formatDate(r.date)}</span>)}
          {r.partner && row((owner ? moneyIn : r.kind === "receipt") ? t("استلمنا من") : t("صرفنا إلى"), r.partner.name)}
          {row(t("الخزينة"), r.journal.name)}
          {r.counter_journal && row(t("الخزينة المقابلة"), r.counter_journal.name)}
          {r.ref && row(t("البيان"), r.ref)}
          {r.invoices.map((i) => <div key={i.id}>{row(t("عن الفاتورة"), <>{p.has("invoices.view") ? <Link className="text-brand-700 hover:underline" href={`/invoices/${i.id}`}>{i.name}</Link> : i.name}
            <span className="block text-xs font-normal text-muted">{t("الإجمالي")} <span className="num">{money.format(i.amount_total)}</span> · {t("المتبقي")} <span className="num">{money.format(i.amount_residual)}</span></span></>)}</div>)}
          {seeBalance && row(owner ? t("رصيد الحساب الجاري (له)") : customer ? t("رصيد الحساب (لنا)") : t("رصيد الحساب (علينا)"), <span className="num">{money.format(r.balance!)}</span>)}
        </dl>
        <footer className="mt-10 grid grid-cols-2 gap-8 text-center text-xs text-muted"><p className="border-t border-line pt-2">{t("المستلم")}</p><p className="border-t border-line pt-2">{t("التوقيع / الختم")}</p></footer>
      </article>
    </>
  );
}

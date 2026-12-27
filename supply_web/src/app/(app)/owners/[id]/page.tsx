import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { ErrorBox, Num, PageHeader, formatDate } from "@/components/ui";
import type { OwnerStatement } from "@/lib/types";
import { PrintButton } from "@/components/print-button";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("كشف حساب شريك") };
}

export default async function OwnerStatementPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const t = await getT();
  const user = await requirePermission("owners.view");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^\d+$/.test(id)) notFound();
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const from = sp.from && iso.test(sp.from) ? sp.from : undefined;
  const to = sp.to && iso.test(sp.to) ? sp.to : undefined;
  const loaded = await attempt(() => odooData<OwnerStatement>("owner_statement", { id: Number(id), date_from: from, date_to: to }, { extUserId: user.odooExtId }));
  const back = <Link href="/owners" className="no-print tap mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t("حسابات الشركاء")}</Link>;
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <>{back}<PageHeader title={t("كشف حساب شريك")} /><ErrorBox message={loaded.error} /></>;
  }
  const s = loaded.data;
  const stat = (label: string, v: number, strong = false) => <div><p className="text-xs text-muted">{label}</p><p className={strong ? "text-xl font-extrabold" : "text-lg font-bold"}><Num v={v} dec /></p></div>;
  return (
    <>
      {back}
      <PageHeader title={`${t("كشف حساب شريك")} — ${s.account.partner.name}`} subtitle={t("الرصيد الموجب للشريك عند الشركة، والسالب عليه.")} actions={<PrintButton />} />
      <div className="space-y-5">
        <form className="card no-print flex flex-wrap items-end gap-3 p-4">
          <label className="block"><span className="label">{t("من تاريخ")}</span><input type="date" name="from" defaultValue={from} className="input" /></label>
          <label className="block"><span className="label">{t("إلى تاريخ")}</span><input type="date" name="to" defaultValue={to} className="input" /></label>
          <button className="btn-secondary">{t("عرض")}</button>
        </form>
        <section className="card grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
          {stat(t("الرصيد الافتتاحي"), s.opening)}{stat(t("سحب"), s.debit)}{stat(t("أودع"), s.credit)}{stat(t("الرصيد الختامي"), s.closing, true)}
        </section>
        <section className="card overflow-hidden">
          <div className="overflow-x-auto"><table className="stack w-full">
            <thead className="bg-canvas/60"><tr><th className="th">{t("التاريخ")}</th><th className="th">{t("المستند")}</th><th className="th">{t("اليومية")}</th><th className="th">{t("البيان")}</th>
              <th className="th">{t("سحب")}</th><th className="th">{t("أودع")}</th><th className="th">{t("الرصيد")}</th></tr></thead>
            <tbody className="divide-y divide-line">
              <tr className="bg-canvas/40"><td className="td" colSpan={6}>{t("رصيد افتتاحي")}</td><td className="td font-bold"><Num v={s.opening} dec /></td></tr>
              {s.lines.map((l) => (
                <tr key={l.id}>
                  <td className="td text-muted">{formatDate(l.date)}</td>
                  <td className="td font-bold" data-l={t("المستند")}>{l.voucher_id ? <Link className="text-brand-700 hover:underline" href={`/cash/${l.voucher_id}`}>{l.document}</Link> : l.document}</td>
                  <td className="td" data-l={t("اليومية")}>{l.journal}</td><td className="td text-muted" data-l={t("البيان")}>{l.label}</td>
                  <td className="td" data-l={t("سحب")}>{l.debit ? <Num v={l.debit} dec /> : ""}</td><td className="td" data-l={t("أودع")}>{l.credit ? <Num v={l.credit} dec /> : ""}</td>
                  <td className="td font-bold" data-l={t("الرصيد")}><Num v={l.balance} dec /></td>
                </tr>))}
            </tbody></table></div>
          {s.truncated && <p className="border-t border-line px-5 py-2 text-xs text-warn">{t("تم عرض أول 2000 حركة؛ ضيّق الفترة.")}</p>}
        </section>
      </div>
    </>
  );
}

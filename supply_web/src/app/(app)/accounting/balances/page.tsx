import Link from "next/link";
import { Banknote, Landmark } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { listPage, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { attempt } from "@/lib/safe";
import { Empty, ErrorBox, Num, PageHeader, formatDate } from "@/components/ui";
import type { CashJournal, PartnerBalance } from "@/lib/types";
import { PartnerLink } from "@/components/partner-link";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("أرصدة العملاء والموردين") };
}

export default async function BalancesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("accounting.ledger");
  const sp = await searchParams;
  const kind = sp.kind === "vendor" ? "vendor" : "customer";
  const opt = { extUserId: user.odooExtId };
  const [loaded, journals] = await Promise.all([
    listPage<PartnerBalance>("balances", user, sp),
    user.permissions.has("cash.view") ? attempt(() => odooData<CashJournal[]>("cash_journals", {}, opt)) : Promise.resolve(null),
  ]);
  const head = <PageHeader title={t("أرصدة العملاء والموردين")} subtitle={t("الرصيد المفتوح لكل عميل أو مورد من القيود المرحَّلة، ومنه كشف الحساب التفصيلي.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const { data: rows, balance_total: total } = loaded.data;
  return (
    <>
      {head}
      <div className="space-y-5">
        {journals?.ok && journals.data.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {journals.data.map((j) => (
              <div key={j.id} className="card p-4">
                <p className="flex items-center gap-2 text-sm font-bold text-muted">{j.type === "cash" ? <Banknote className="size-4" /> : <Landmark className="size-4" />}{j.name}</p>
                <p className="mt-1 text-xl font-extrabold"><Num v={j.balance} dec /> <span className="text-xs font-semibold text-muted">{j.currency}</span></p>
              </div>))}
          </div>
        )}
        <div>
        <ListToolbar base="/accounting/balances" list="balances" sp={sp} dates={false} placeholder={t("بحث بالاسم…")} chips={[
          { label: "النوع", field: "kind", options: [["customer", "العملاء"], ["vendor", "الموردون"]], current: kind }, { label: "الأرصدة", field: "zero", options: [["", "المفتوحة فقط"], ["1", "كل الأرصدة"]] }]} />
        <section className="card overflow-hidden">
          <p className="border-b border-line px-5 py-3 text-sm text-muted">{kind === "customer" ? t("إجمالي المستحق لنا") : t("إجمالي المستحق علينا")}: <b className="text-ink"><Num v={total ?? 0} dec /></b></p>
          {rows.length === 0 ? <Empty title={t("لا توجد أرصدة")} /> : (
            <div className="overflow-x-auto"><table className="stack w-full">
              <thead className="bg-canvas/60"><tr><th className="th">{kind === "customer" ? t("العميل") : t("المورد")}</th><th className="th">{t("مدين")}</th>
                <th className="th">{t("دائن")}</th><th className="th">{t("الرصيد")}</th><th className="th">{t("آخر حركة")}</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-line">{rows.map((r) => (
                <tr key={r.partner.id}>
                  <td className="td"><PartnerLink partner={r.partner} kind={kind} /></td>
                  <td className="td" data-l={t("مدين")}><Num v={r.debit} dec /></td><td className="td" data-l={t("دائن")}><Num v={r.credit} dec /></td>
                  <td className="td font-extrabold" data-l={t("الرصيد")}><Num v={r.balance} dec /></td><td className="td text-muted" data-l={t("آخر حركة")}>{formatDate(r.last_date)}</td>
                  <td className="td"><Link className="font-semibold text-brand-700 hover:underline" href={`/accounting/balances/${kind}/${r.partner.id}`}>{t("كشف الحساب")}</Link></td>
                </tr>))}</tbody></table></div>
          )}
        </section>
        <Pager base="/accounting/balances" sp={sp} page={loaded.page} pages={loaded.pages} />
        </div>
      </div>
    </>
  );
}

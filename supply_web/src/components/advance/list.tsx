import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooPage } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { redactAdvance } from "@/lib/prices";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { AdvanceKind, AdvanceSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { ADVANCE, ADVANCE_STATE, PAYMENT_STATE } from "./labels";

const PAGE = 25;
export type AdvanceSP = { q?: string; state?: string; page?: string };
const FILTERS: [string, string][] = [["", "الكل"], ["draft", "مسودات"], ["validated", "معتمدة"], ["cancelled", "ملغاة"], ["discrepancy", "فيها فروقات"]];

/** Server page: the pre-deliveries or the pre-receipts. */
export async function AdvanceList({ kind, searchParams }: { kind: AdvanceKind; searchParams: Promise<AdvanceSP> }) {
  const t = await getT();
  const L = ADVANCE[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const filter = FILTERS.some(([v]) => v === sp.state) ? sp.state! : "";
  const href = (patch: Partial<AdvanceSP>) => {
    const qs = new URLSearchParams(Object.entries({ ...sp, page: undefined, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `${L.base}${qs.size ? `?${qs}` : ""}`;
  };
  const loaded = await attempt(() => odooPage<AdvanceSummary>("advance_search", {
    kind, query: sp.q || undefined, offset: (page - 1) * PAGE, limit: PAGE,
    ...(filter === "discrepancy" ? { discrepancy: true } : filter ? { state: [filter] } : {}),
  }, { extUserId: user.odooExtId }));
  const head = <PageHeader title={t(L.title)} subtitle={t(L.subtitle)}
    actions={user.permissions.has(`${L.perm}.edit` as Permission) && <Link href={`${L.base}/new`} className="btn-primary"><Plus className="size-4" /> {t(L.newTitle)}</Link>} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const rows = loaded.data.data.map((d) => redactAdvance(d, user.permissions));
  const pages = Math.max(1, Math.ceil(loaded.data.total / PAGE));
  return (
    <>
      {head}
      <div className="card mb-4 space-y-3 p-4">
        <form action={L.base} className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={sp.q} className="input ps-9" placeholder={t("ابحث بالرقم أو الشريك أو رقم الأمر أو الصنف…")} aria-label={t("بحث")} />
          {filter && <input type="hidden" name="state" value={filter} />}
        </form>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-bold text-muted">{t("الحالة")}</span>
          {FILTERS.map(([v, text]) => (
            <Link key={v} href={href({ state: v })} aria-current={filter === v ? "true" : undefined}
              className={clsx("chip", filter === v ? "border-brand-500 bg-brand-500 text-white" : "border-line bg-surface hover:border-brand-200")}>{t(text)}</Link>
          ))}
        </div>
      </div>
      <div className="card overflow-hidden">
        {rows.length === 0 ? <Empty title={t("لا توجد مستندات مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الرقم")}</th><th className="th">{t(L.partner)}</th><th className="th">{t("التاريخ")}</th>
              <th className="th">{t("المخزن")}</th><th className="th">{t("الحالة")}</th><th className="th">{t("الدفع")}</th><th className="th">{t("الإجمالي")}</th></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((d) => (
              <tr key={d.id} className="hover:bg-canvas/50">
                <td className="td whitespace-nowrap"><Link href={`${L.base}/${d.id}`} className="font-bold text-brand-700 hover:underline">{d.name}</Link></td>
                <td className="td">{d.partner.name}</td>
                <td className="td whitespace-nowrap text-muted">{formatDate(d.date)}</td>
                <td className="td text-sm">{d.warehouse.name}</td>
                <td className="td"><span className="flex flex-wrap gap-1"><Badge tone={ADVANCE_STATE[d.state].tone}>{t(ADVANCE_STATE[d.state].label)}</Badge>
                  {d.has_discrepancy && <Badge tone="amber"><AlertTriangle className="size-3" /> {t("فروقات")}</Badge>}</span></td>
                <td className="td">{d.state === "validated" ? <Badge tone={PAYMENT_STATE[d.payment_state].tone}>{t(PAYMENT_STATE[d.payment_state].label)}</Badge> : "—"}</td>
                <td className="td whitespace-nowrap font-semibold">{d.prices_hidden ? <span className="text-muted">—</span> : <><span className="num">{money.format(d.amount_total)}</span> <span className="text-xs text-muted">{d.currency}</span></>}</td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      {pages > 1 && (
        <nav className="mt-3 flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-sm" aria-label={t("الصفحات")}>
          {page > 1 ? <Link className="btn-secondary" href={href({ page: String(page - 1) })}><ChevronRight className="size-4 ltr:rotate-180" /> {t("السابق")}</Link> : <span />}
          <span className="text-muted">{t("صفحة")} <span className="num">{page}</span> {t("من")} <span className="num">{pages}</span></span>
          {page < pages ? <Link className="btn-secondary" href={href({ page: String(page + 1) })}>{t("التالي")} <ChevronLeft className="size-4 ltr:rotate-180" /></Link> : <span />}
        </nav>
      )}
    </>
  );
}

import Link from "next/link";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooPage } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { redactTrade } from "@/lib/prices";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { TradeKind, TradeSummary } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { INVOICE_STATUS, MOVE_STATUS, TRADE, TRADE_STATE } from "./labels";

const PAGE = 25;
type SP = { q?: string; state?: string; page?: string };
const STATES: Record<TradeKind, [string, string, string[] | undefined][]> = {
  sale: [["", "الكل", undefined], ["draft", "عروض أسعار", ["draft", "sent"]], ["sale", "مؤكدة", ["sale"]], ["cancel", "ملغاة", ["cancel"]]],
  purchase: [["", "الكل", undefined], ["draft", "طلبات عروض", ["draft", "sent", "to approve"]], ["purchase", "مؤكدة", ["purchase"]], ["cancel", "ملغاة", ["cancel"]]],
};

/** Server page: the list of plain sales or purchase orders. */
export async function TradeList({ kind, searchParams }: { kind: TradeKind; searchParams: Promise<SP> }) {
  const t = await getT();
  const L = TRADE[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const filter = STATES[kind].find(([v]) => v === (sp.state ?? "")) ?? STATES[kind][0];
  const href = (patch: Partial<SP>) => {
    const qs = new URLSearchParams(Object.entries({ ...sp, page: undefined, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `${L.base}${qs.size ? `?${qs}` : ""}`;
  };
  const loaded = await attempt(() => odooPage<TradeSummary>("trade_search", {
    kind, query: sp.q || undefined, state: filter[2], offset: (page - 1) * PAGE, limit: PAGE,
  }, { extUserId: user.odooExtId }));
  const head = <PageHeader title={t(L.title)} subtitle={t("تسير بقواعد أودو: تأكيد ثم تسليم/استلام ثم فاتورة، تلقائياً أو يدوياً حسب إعدادات سير العمل.")}
    actions={user.permissions.has(`${L.perm}.edit` as Permission) && <Link href={`${L.base}/new`} className="btn-primary"><Plus className="size-4" /> {t(L.newTitle)}</Link>} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const rows = loaded.data.data.map((o) => redactTrade(o, user.permissions));
  const pages = Math.max(1, Math.ceil(loaded.data.total / PAGE));
  return (
    <>
      {head}
      <div className="card mb-4 space-y-3 p-4">
        <form action={L.base} className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={sp.q} className="input ps-9" placeholder={t("ابحث بالرقم أو الشريك أو المرجع أو الصنف…")} aria-label={t("بحث")} />
          {sp.state && <input type="hidden" name="state" value={sp.state} />}
        </form>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-bold text-muted">{t("الحالة")}</span>
          {STATES[kind].map(([v, text]) => (
            <Link key={v} href={href({ state: v })} aria-current={filter[0] === v ? "true" : undefined}
              className={clsx("chip", filter[0] === v ? "border-brand-500 bg-brand-500 text-white" : "border-line bg-surface hover:border-brand-200")}>{t(text)}</Link>
          ))}
        </div>
      </div>
      <div className="card overflow-hidden">
        {rows.length === 0 ? <Empty title={t("لا توجد أوامر مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الرقم")}</th><th className="th">{t(L.partner)}</th><th className="th">{t("التاريخ")}</th>
              <th className="th">{t("الحالة")}</th><th className="th">{kind === "sale" ? t("التسليم") : t("الاستلام")}</th><th className="th">{t("الفوترة")}</th><th className="th">{t("الإجمالي")}</th></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((o) => (
              <tr key={o.id} className="hover:bg-canvas/50">
                <td className="td whitespace-nowrap"><Link href={`${L.base}/${o.id}`} className="font-bold text-brand-700 hover:underline">{o.name}</Link>
                  {o.partner_ref && <div className="text-xs text-muted">{o.partner_ref}</div>}</td>
                <td className="td">{o.partner.name}</td>
                <td className="td whitespace-nowrap text-muted">{formatDate(o.date_order)}</td>
                <td className="td"><Badge tone={o.state === "cancel" ? "red" : ["sale", "purchase"].includes(o.state) ? "brand" : "slate"}>{t(TRADE_STATE[o.state] ?? o.state)}</Badge></td>
                <td className="td text-sm">{["sale", "purchase"].includes(o.state) ? t(MOVE_STATUS[o.move_status] ?? o.move_status) : "—"}</td>
                <td className="td text-sm">{t(INVOICE_STATUS[o.invoice_status] ?? o.invoice_status)}</td>
                <td className="td whitespace-nowrap font-semibold">{o.prices_hidden ? <span className="text-muted">—</span> : <><span className="num">{money.format(o.amount_total)}</span> <span className="text-xs text-muted">{o.currency}</span></>}</td>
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

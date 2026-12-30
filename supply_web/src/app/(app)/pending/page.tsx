import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { odooPage } from "@/lib/odoo";
import type { Permission } from "@/lib/permissions";
import { redactPending } from "@/lib/prices";
import { attempt } from "@/lib/safe";
import { Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, PageHeader, formatDate, money } from "@/components/ui";
import type { PendingDocument } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("بانتظار الاعتماد") };
}

const LIMIT = 50;
const KIND: Record<PendingDocument["kind"], { label: string; base: string; perm: Permission }> = {
  delivery: { label: "تسليم مسبق", base: "/pre-deliveries", perm: "predelivery.view" },
  receipt: { label: "استلام مسبق", base: "/pre-receipts", perm: "prereceipt.view" },
  sale_return: { label: "مرتجع مبيعات", base: "/sales-returns", perm: "salesreturn.view" },
  purchase_return: { label: "مردود مشتريات", base: "/purchase-returns", perm: "purchasereturn.view" },
};

export default async function PendingPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const t = await getT();
  const user = await requirePermission("documents.approve");
  const sp = await searchParams;
  const page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const loaded = await attempt(() => odooPage<PendingDocument>("pending_documents", { offset: (page - 1) * LIMIT, limit: LIMIT }, { extUserId: user.odooExtId }));
  const head = <PageHeader title={t("بانتظار الاعتماد")} subtitle={t("بضاعة تحركت في المخزن وما زالت مستنداتها مسودة. الاعتماد يتم في أودو: تأكيد الأمر ثم ترحيل الفاتورة أو الإشعار.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const rows = loaded.data.data.map((d) => redactPending(d, user.permissions));
  const trade = (d: PendingDocument) => (user.permissions.has(d.side === "sale" ? "sales.view" : "purchases.view") ? (d.side === "sale" ? "/sales" : "/purchases") : null);
  const link = "font-bold text-brand-700 hover:underline";
  return (
    <>
      {head}
      <div className="card overflow-hidden">
        {rows.length === 0 ? <Empty title={t("لا يوجد ما ينتظر الاعتماد")} /> : (
          <div className="overflow-x-auto"><table className="stack w-full min-w-[46rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("المستند")}</th><th className="th">{t("الشريك")}</th><th className="th">{t("التاريخ")}</th><th className="th">{t("الإجمالي")}</th><th className="th">{t("المطلوب")}</th></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((d) => {
              const k = KIND[d.kind], base = trade(d), returned = d.kind.endsWith("return");
              return (
                <tr key={`${d.kind}-${d.id}`} className="hover:bg-canvas/50">
                  <td className="td whitespace-nowrap">{user.permissions.has(k.perm) ? <Link href={`${k.base}/${d.id}`} className={link}>{d.name}</Link> : <b>{d.name}</b>}
                    <div className="text-xs text-muted">{t(k.label)}</div></td>
                  <td className="td" data-l={t("الشريك")}>{d.partner.name}</td>
                  <td className="td whitespace-nowrap text-muted" data-l={t("التاريخ")}>{formatDate(d.date)}</td>
                  <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}>{d.prices_hidden ? "—" : <><span className="num">{money.format(d.amount_total)}</span> <span className="text-xs text-muted">{d.currency}</span></>}</td>
                  <td className="td" data-l={t("المطلوب")}><div className="flex flex-wrap items-center gap-1.5 text-sm">
                    {d.order && <Badge tone="amber">{t("تأكيد الأمر")} {base ? <Link href={`${base}/${d.order.id}`} className="underline">{d.order.name}</Link> : d.order.name}</Badge>}
                    {d.invoices.map((m) => <Badge key={m.id} tone="amber">{user.permissions.has("invoices.view")
                      ? <Link href={`/invoices/${m.id}`} className="underline">{t(returned ? "ترحيل الإشعار" : "ترحيل الفاتورة")}</Link> : t(returned ? "ترحيل الإشعار" : "ترحيل الفاتورة")}</Badge>)}
                    {d.payment_missing && <Badge tone="slate">{t("تسجيل الدفعة")}</Badge>}
                  </div></td>
                </tr>
              );
            })}</tbody></table></div>
        )}
      </div>
      <Pager base="/pending" sp={sp} page={page} pages={Math.max(1, Math.ceil(loaded.data.total / LIMIT))} />
    </>
  );
}

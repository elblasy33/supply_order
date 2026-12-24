import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { listPage, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { Badge, Empty, ErrorBox, Num, PageHeader } from "@/components/ui";
import type { PartnerRow } from "@/lib/types";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("العملاء والموردون") };
}

export default async function PartnersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("partners.view");
  const sp = await searchParams;
  const kind = sp.kind === "vendor" ? "vendor" : "customer";
  const loaded = await listPage<PartnerRow>("partners", user, sp);
  const head = <PageHeader title={t("العملاء والموردون")} subtitle={t("افتح أي اسم لترى رصيده وفواتيره وآخر أسعاره وطلباته في صفحة واحدة.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  const rows = loaded.data.data, amounts = user.permissions.has("accounting.ledger");
  return (
    <>
      {head}
      <ListToolbar base="/partners" list="partners" sp={sp} dates={false} placeholder={t("ابحث بالاسم أو الكود أو الهاتف…")} chips={[
        { label: "النوع", field: "kind", options: [["customer", "العملاء"], ["vendor", "الموردون"]], current: kind }, { label: "السداد", field: "late", options: [["", "الكل"], ["1", "المتأخرون"]] }]} />
      <div className="card overflow-hidden">
        {rows.length === 0 ? <Empty title={t("لا توجد نتائج مطابقة")} /> : (
          <div className="overflow-x-auto"><table className="stack w-full">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الاسم")}</th><th className="th">{t("الهاتف")}</th>{amounts && <><th className="th">{t("الرصيد")}</th><th className="th">{t("حد الائتمان")}</th></>}<th className="th">{t("السداد")}</th></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((r) => (
              <tr key={r.id} className="hover:bg-canvas/50">
                <td className="td"><Link className="font-bold text-brand-700 hover:underline" href={`/partners/${kind}/${r.id}`}>{r.name}</Link>{r.ref && <div className="text-xs text-muted"><span className="num">{r.ref}</span></div>}</td>
                <td className="td" data-l={t("الهاتف")}>{r.phone ? <span className="num">{r.phone}</span> : <span className="text-muted">—</span>}</td>
                {amounts && <><td className="td font-extrabold" data-l={t("الرصيد")}><Num v={r.balance} dec /></td><td className="td" data-l={t("حد الائتمان")}>{r.credit_limit ? <Num v={r.credit_limit} dec /> : <span className="text-muted">—</span>}</td></>}
                <td className="td" data-l={t("السداد")}><span className="inline-flex flex-wrap gap-1">{r.overdue_days > 0 ? <Badge tone="amber">{t("متأخر {0} يوم", { 0: r.overdue_days })}</Badge> : <span className="text-muted">—</span>}{r.over_limit && <Badge tone="red">{t("تجاوز الحد")}</Badge>}</span></td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      <Pager base="/partners" sp={sp} page={loaded.page} pages={loaded.pages} />
    </>
  );
}

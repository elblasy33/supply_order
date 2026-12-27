import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { listPage, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { attempt } from "@/lib/safe";
import { ErrorBox, PageHeader } from "@/components/ui";
import type { CashJournal, CashMove } from "@/lib/types";
import { CashPanel } from "./panel";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("الخزائن والنقدية") };
}

export default async function CashPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("cash.view");
  const sp = await searchParams;
  const [journals, moves] = await Promise.all([
    attempt(() => odooData<CashJournal[]>("cash_journals", {}, { extUserId: user.odooExtId })),
    listPage<CashMove>("cash", user, sp),
  ]);
  const head = <PageHeader title={t("الخزائن والنقدية")} subtitle={t("قبض وصرف نقدية دون تسوية بالفواتير، وتحويل الأموال بين الخزائن.")} />;
  if (!journals.ok) return <>{head}<ErrorBox message={journals.error} /></>;
  if (!moves.ok) return <>{head}<ErrorBox message={moves.error} /></>;
  const p = user.permissions;
  const may = { receipt: p.has("cash.receive"), payment: p.has("cash.pay"), transfer: p.has("cash.transfer") };
  const start = sp.new && Object.hasOwn(may, sp.new) && may[sp.new as keyof typeof may] ? (sp.new as keyof typeof may) : null;
  return (
    <>
      {head}
      <CashPanel key={start ?? "list"} journals={journals.data} moves={moves.data.data} start={start} can={{ receive: may.receipt, pay: may.payment, transfer: may.transfer }}
        pager={<Pager base="/cash" sp={sp} page={moves.page} pages={moves.pages} />}>
        <ListToolbar base="/cash" list="cash" sp={{ ...sp, new: undefined }} amounts placeholder={t("ابحث بالرقم أو الطرف أو البيان…")} chips={[
          { label: "النوع", field: "kind", options: [["", "كل الأنواع"], ["receipt", "قبض"], ["payment", "صرف"], ["transfer", "تحويل"], ["owner", "جاري شريك"]] },
          { label: "الخزينة", field: "journal", options: [["", "كل الخزائن"], ...journals.data.map((j) => [String(j.id), j.name] as [string, string])] }]} />
      </CashPanel>
    </>
  );
}

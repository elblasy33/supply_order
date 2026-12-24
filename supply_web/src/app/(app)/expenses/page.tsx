import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { listPage, type SP } from "@/lib/lists";
import { ListToolbar, Pager } from "@/components/list-toolbar";
import { attempt } from "@/lib/safe";
import { ErrorBox, PageHeader } from "@/components/ui";
import type { CashJournal, ExpenseRow } from "@/lib/types";
import { ExpenseForm } from "./form";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("المصروفات") };
}

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("expenses.create");
  const sp = await searchParams;
  const [journals, rows] = await Promise.all([
    attempt(() => odooData<CashJournal[]>("cash_journals", {}, { extUserId: user.odooExtId })),
    listPage<ExpenseRow>("expenses", user, sp),
  ]);
  const head = <PageHeader title={t("المصروفات")} subtitle={t("مصروف على الشركة من خزينة محددة، يُسجَّل في وحدة النفقات بأودو ولا يُنسب لأي موظف.")} />;
  if (!journals.ok) return <>{head}<ErrorBox message={journals.error} /></>;
  if (!rows.ok) return <>{head}<ErrorBox message={rows.error} /></>;
  return (
    <>
      {head}
      <ExpenseForm journals={journals.data} rows={rows.data.data}><ListToolbar base="/expenses" list="expenses" sp={sp} amounts /></ExpenseForm>
      <Pager base="/expenses" sp={sp} page={rows.page} pages={rows.pages} />
    </>
  );
}

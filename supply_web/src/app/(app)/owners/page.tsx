import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { Empty, ErrorBox, PageHeader } from "@/components/ui";
import type { CashJournal, OwnerAccount } from "@/lib/types";
import { OwnersPanel } from "./panel";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("حسابات الشركاء") };
}

/** The owners' current accounts: what each put in and took out, and moving money between them and the treasuries. */
export default async function OwnersPage() {
  const t = await getT();
  const user = await requirePermission("owners.view");
  const opt = { extUserId: user.odooExtId };
  const may = user.permissions.has("owners.transfer");
  const [accounts, journals] = await Promise.all([
    attempt(() => odooData<OwnerAccount[]>("owner_accounts", {}, opt)),
    may ? attempt(() => odooData<CashJournal[]>("cash_journals", {}, opt)) : Promise.resolve(null),
  ]);
  const head = <PageHeader title={t("حسابات الشركاء")} subtitle={t("الحساب الجاري ورأس المال لكل شريك: ما أودعه وما سحبه، والتحويل بينه وبين الخزائن.")} />;
  if (!accounts.ok) return <>{head}<ErrorBox message={accounts.error} /></>;
  if (journals && !journals.ok) return <>{head}<ErrorBox message={journals.error} /></>;
  return (
    <>
      {head}
      {accounts.data.length === 0
        ? <div className="card"><Empty title={t("لا توجد حسابات شركاء بعد")} hint={t("في أودو افتح الحساب من شجرة الحسابات وحدد «حساب جاري لـ».")} /></div>
        : <OwnersPanel accounts={accounts.data} journals={journals?.data.map((j) => ({ id: j.id, name: j.name, balance: user.permissions.has("cash.view") ? j.balance : null })) ?? null} />}
    </>
  );
}

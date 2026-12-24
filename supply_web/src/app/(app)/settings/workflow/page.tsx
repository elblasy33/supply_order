import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { ErrorBox, PageHeader } from "@/components/ui";
import type { WorkflowSettings } from "@/lib/types";
import { WorkflowForm } from "./form";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("سير العمل") };
}

export default async function WorkflowPage() {
  const t = await getT();
  const user = await requirePermission("settings.workflow");
  const loaded = await attempt(() => odooData<WorkflowSettings>("workflow_settings", {}, { extUserId: user.odooExtId }));
  const head = <PageHeader title={t("سير العمل")} subtitle={t("ماذا يحدث تلقائياً عند تأكيد أمر التوريد. يسري على كل المستخدمين.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  return <>{head}<WorkflowForm initial={loaded.data} /></>;
}

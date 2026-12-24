import { redirect } from "next/navigation";
import { dashboardSections, homeOf } from "@/lib/nav";
import { redactDashboard } from "@/lib/prices";
import { requireUser } from "@/lib/auth";
import { TZ } from "@/lib/tz";
import { getT } from "@/lib/i18n/server";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { ErrorBox, PageHeader } from "@/components/ui";
import type { DashboardData } from "@/lib/types";
import { DashboardView } from "./dashboard-view";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("لوحة التحكم") };
}

const PERIODS = [7, 30, 90, 365];

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const t = await getT();
  const user = await requireUser();
  const sections = dashboardSections(user.permissions); // each part is asked for only when this user may see it
  if (sections.length === 0) {
    const home = homeOf(user.permissions);
    if (home) redirect(home);
    return <PageHeader title={t("أهلاً {0}", { 0: user.name })} subtitle={t("لم يُمنح دورك أي صلاحية بعد. اطلب من مدير النظام إضافتها.")} />;
  }
  const asked = Number((await searchParams).days);
  const days = PERIODS.includes(asked) ? asked : 30;
  const loaded = await attempt(async () => redactDashboard(await odooData<DashboardData>("dashboard", { days, sections }, { extUserId: user.odooExtId, tz: TZ }), user.permissions));
  if (!loaded.ok) return <><PageHeader title={t("لوحة التحكم")} /><ErrorBox message={loaded.error} /></>;
  return (
    <>
      <PageHeader
        title={t("أهلاً {0}", { 0: user.name })}
        subtitle={t("ما يحتاج منك إجراءً الآن، وحركة الفترة")}
      />
      <DashboardView data={loaded.data} days={days} />
    </>
  );
}

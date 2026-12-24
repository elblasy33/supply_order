import { requirePermission } from "@/lib/auth";
import { warehouseChoices } from "@/lib/warehouses";
import { ErrorBox, PageHeader } from "@/components/ui";
import { NewOrderForm } from "./form";
import { startOrder } from "@/lib/start-order";
import type { SP } from "@/lib/lists";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("أمر توريد جديد") };
}

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("orders.create");
  const sp = await searchParams;
  const [warehouses, start] = await Promise.all([warehouseChoices(user.odooExtId), startOrder(user, "supply", sp.kind === "purchase" ? "purchase" : "sale", sp)]);
  return (
    <>
      <PageHeader title={t("أمر توريد جديد")} subtitle={t("ابدأ من هنا: عرض السعر والتسليم والفاتورة تُنشأ من الأمر في أي وقت.")} />
      {warehouses.ok ? <NewOrderForm can={[...user.permissions]} warehouses={warehouses.data} start={start} /> : <ErrorBox message={warehouses.error} />}
    </>
  );
}

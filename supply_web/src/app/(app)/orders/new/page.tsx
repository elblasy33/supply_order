import { requirePermission } from "@/lib/auth";
import { warehouseChoices } from "@/lib/warehouses";
import { ErrorBox, PageHeader } from "@/components/ui";
import { NewOrderForm } from "./form";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("أمر توريد جديد") };
}

export default async function NewOrderPage() {
  const t = await getT();
  const user = await requirePermission("orders.create");
  const warehouses = await warehouseChoices(user.odooExtId);
  return (
    <>
      <PageHeader title={t("أمر توريد جديد")} subtitle={t("ابدأ من هنا: عرض السعر والتسليم والفاتورة تُنشأ من الأمر في أي وقت.")} />
      {warehouses.ok ? <NewOrderForm can={[...user.permissions]} warehouses={warehouses.data} /> : <ErrorBox message={warehouses.error} />}
    </>
  );
}

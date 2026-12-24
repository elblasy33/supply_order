import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { ErrorBox, PageHeader } from "@/components/ui";
import type { Warehouse } from "@/lib/types";
import { TransferForm } from "./form";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("تحويل بين المخازن") };
}

export default async function TransferPage() {
  const t = await getT();
  const user = await requirePermission("warehouse.transfer");
  const loaded = await attempt(() => odooData<Warehouse[]>("warehouse_list", {}, { extUserId: user.odooExtId }));
  const head = <PageHeader title={t("تحويل بين المخازن")} subtitle={t("انقل أصنافاً من مخزن لآخر: يُنشأ إذن تحويل يُعدّ ويُؤكَّد من شاشة المخزن.")} />;
  if (!loaded.ok) return <>{head}<ErrorBox message={loaded.error} /></>;
  return <>{head}<TransferForm warehouses={loaded.data} /></>;
}

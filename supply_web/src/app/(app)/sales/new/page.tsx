import { requirePermission } from "@/lib/auth";
import { warehouseChoices } from "@/lib/warehouses";
import { ErrorBox, PageHeader } from "@/components/ui";
import { TradeNewForm } from "@/components/trade/new-form";
import { TRADE } from "@/components/trade/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(TRADE.sale.newTitle) };
}

export default async function Page() {
  const t = await getT();
  const user = await requirePermission("sales.edit");
  const warehouses = await warehouseChoices(user.odooExtId);
  return (
    <>
      <PageHeader title={t(TRADE.sale.newTitle)} subtitle={t("يُنشأ كعرض سعر، ثم يُؤكَّد ويسير بقواعد أودو.")} />
      {warehouses.ok ? <TradeNewForm kind="sale" can={[...user.permissions]} warehouses={warehouses.data} /> : <ErrorBox message={warehouses.error} />}
    </>
  );
}

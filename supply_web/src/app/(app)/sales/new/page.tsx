import { requirePermission } from "@/lib/auth";
import { warehouseChoices } from "@/lib/warehouses";
import { ErrorBox, PageHeader } from "@/components/ui";
import { TradeNewForm } from "@/components/trade/new-form";
import { TRADE } from "@/components/trade/labels";
import { startOrder } from "@/lib/start-order";
import type { SP } from "@/lib/lists";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(TRADE.sale.newTitle) };
}

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getT();
  const user = await requirePermission("sales.edit");
  const sp = await searchParams;
  const [warehouses, start] = await Promise.all([warehouseChoices(user.odooExtId), startOrder(user, "trade", "sale", sp)]);
  return (
    <>
      <PageHeader title={t(TRADE.sale.newTitle)} subtitle={t("يُنشأ كعرض سعر، ثم يُؤكَّد ويسير بقواعد أودو.")} />
      {warehouses.ok ? <TradeNewForm kind="sale" can={[...user.permissions]} warehouses={warehouses.data} start={start} /> : <ErrorBox message={warehouses.error} />}
    </>
  );
}

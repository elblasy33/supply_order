import { TradeDetail } from "@/components/trade/detail";
import { TRADE } from "@/components/trade/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(TRADE.sale.one) };
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <TradeDetail kind="sale" params={params} />;
}

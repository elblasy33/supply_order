import { TradeList } from "@/components/trade/list";
import { TRADE } from "@/components/trade/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(TRADE.purchase.title) };
}

export default function Page({ searchParams }: { searchParams: Promise<{ q?: string; state?: string; page?: string }> }) {
  return <TradeList kind="purchase" searchParams={searchParams} />;
}

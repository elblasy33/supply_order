import { ReturnDetail } from "@/components/returns/detail";
import { RETURN } from "@/components/returns/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(RETURN.purchase.one) };
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ReturnDetail kind="purchase" params={params} />;
}

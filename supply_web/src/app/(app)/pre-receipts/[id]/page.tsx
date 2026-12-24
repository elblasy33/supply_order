import { AdvanceDetail } from "@/components/advance/detail";
import { ADVANCE } from "@/components/advance/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(ADVANCE.receipt.one) };
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <AdvanceDetail kind="receipt" params={params} />;
}

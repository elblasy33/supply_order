import { ReturnList } from "@/components/returns/list";
import { RETURN } from "@/components/returns/labels";
import type { SP } from "@/lib/lists";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(RETURN.purchase.title) };
}

export default function Page({ searchParams }: { searchParams: Promise<SP> }) {
  return <ReturnList kind="purchase" searchParams={searchParams} />;
}

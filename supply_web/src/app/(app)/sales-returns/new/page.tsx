import { ReturnNew } from "@/components/returns/detail";
import { RETURN } from "@/components/returns/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(RETURN.sale.newTitle) };
}

export default function Page({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  return <ReturnNew kind="sale" searchParams={searchParams} />;
}

import { AdvanceList, type AdvanceSP } from "@/components/advance/list";
import { ADVANCE } from "@/components/advance/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(ADVANCE.delivery.title) };
}

export default function Page({ searchParams }: { searchParams: Promise<AdvanceSP> }) {
  return <AdvanceList kind="delivery" searchParams={searchParams} />;
}

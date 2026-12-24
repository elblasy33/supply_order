import { AdvanceNew } from "@/components/advance/detail";
import { ADVANCE } from "@/components/advance/labels";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t(ADVANCE.delivery.newTitle) };
}

export default function Page() {
  return <AdvanceNew kind="delivery" />;
}

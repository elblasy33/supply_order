import { requirePermission } from "@/lib/auth";
import { VanApp } from "@/components/van/app";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("وضع المندوب") };
}

/** Kept on the phone and opened without a network: it holds no data of its own, the screen reads what the device keeps. */
export default async function VanPage() {
  const user = await requirePermission("van.use");
  return <VanApp user={user.id} />;
}

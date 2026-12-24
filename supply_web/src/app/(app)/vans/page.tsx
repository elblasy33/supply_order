import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { getT } from "@/lib/i18n/server";
import { odooData, odooPage } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { TZ } from "@/lib/tz";
import type { CashJournal } from "@/lib/types";
import type { VanClose, VanRow } from "@/lib/van";
import { warehouseChoices } from "@/lib/warehouses";
import { ErrorBox, PageHeader } from "@/components/ui";
import { VansManager } from "./manager";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("السيارات والعهدة") };
}

export default async function VansPage() {
  const t = await getT();
  const user = await requirePermission("van.manage");
  const opt = { extUserId: user.odooExtId, tz: TZ };
  const [loaded, warehouses] = await Promise.all([
    attempt(() => Promise.all([
      odooData<VanRow[]>("van_list", {}, opt), odooPage<VanClose>("van_close_search", { limit: 30 }, opt), odooData<CashJournal[]>("cash_journals", {}, opt),
    ])),
    warehouseChoices(user.odooExtId),
  ]);
  const header = <PageHeader title={t("السيارات والعهدة")} subtitle={t("سيارة كل مندوب وخط سيره، وما معه الآن من نقدية، واستلام تقفيل اليوم.")} />;
  if (!loaded.ok) return <>{header}<ErrorBox message={loaded.error} /></>;
  if (!warehouses.ok) return <>{header}<ErrorBox message={warehouses.error} /></>;
  const [vans, closings, journals] = loaded.data;
  // only who can open the salesman's screen can be given a van
  const people = (db().prepare("SELECT u.id, u.name, u.odoo_ext_id AS ext, r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 ORDER BY u.name").all() as { id: number; name: string; ext: number | null; permissions: string }[])
    .filter((p) => (JSON.parse(p.permissions) as string[]).includes("van.use")).map(({ id, name, ext }) => ({ id, name, ext }));
  return <>{header}<VansManager vans={vans} closings={closings.data} people={people} warehouses={warehouses.data} journals={journals.map(({ id, name, type }) => ({ id, name, type }))} /></>;
}

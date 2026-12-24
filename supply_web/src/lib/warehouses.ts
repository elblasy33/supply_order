import "server-only";
import { odooData } from "./odoo";
import { attempt } from "./safe";
import type { WarehouseRef } from "./types";

/** The warehouses to choose from, for any screen that makes or edits an order (names only). */
export async function warehouseChoices(extUserId: number | null) {
  const loaded = await attempt(() => odooData<WarehouseRef[]>("warehouse_list", {}, { extUserId }));
  return loaded.ok ? { ok: true as const, data: loaded.data.map(({ id, name }) => ({ id, name })) } : loaded;
}

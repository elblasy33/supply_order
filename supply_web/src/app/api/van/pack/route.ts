import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { guard } from "@/lib/guard";
import { odooData } from "@/lib/odoo";
import { TZ } from "@/lib/tz";
import type { VanPack } from "@/lib/van";

/** Everything the salesman's phone keeps for the day. The van is the signed-in user's own: Odoo finds it by the user. */
export async function GET() {
  if (!(await getCurrentUser())) return new NextResponse(null, { status: 401 });
  const res = await guard("van.use", async (u) => ({ ...(await odooData<VanPack>("van_pack", {}, { extUserId: u.extId, tz: TZ })), may_price: u.permissions.has("van.price") }));
  return NextResponse.json(res, { headers: { "cache-control": "no-store" } });
}

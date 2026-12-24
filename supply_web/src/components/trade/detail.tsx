import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { warehouseChoices } from "@/lib/warehouses";
import { redactTrade } from "@/lib/prices";
import { Badge, ErrorBox, PageHeader, formatDate } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { TradeKind, TradeOrder } from "@/lib/types";
import { PartnerLink } from "@/components/partner-link";
import { getT } from "@/lib/i18n/server";
import { TRADE, TRADE_STATE } from "./labels";
import { TradeWorkspace } from "./workspace";

export async function TradeDetail({ kind, params }: { kind: TradeKind; params: Promise<{ id: string }> }) {
  const t = await getT();
  const L = TRADE[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const loaded = await attempt(() => odooData<TradeOrder>("trade_read", { kind, id }, { extUserId: user.odooExtId }));
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <><PageHeader title={t(L.one)} /><ErrorBox message={loaded.error} /></>;
  }
  const order = redactTrade(loaded.data, user.permissions);
  const warehouses = await warehouseChoices(user.odooExtId);
  return (
    <>
      <Link href={L.base} className="tap mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t(L.title)}</Link>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{order.name} <Badge tone={order.state === "cancel" ? "red" : ["sale", "purchase"].includes(order.state) ? "brand" : "slate"}>{t(TRADE_STATE[order.state] ?? order.state)}</Badge></span>}
        subtitle={<span className="flex flex-wrap gap-x-3"><PartnerLink partner={order.partner} kind={L.role} /><span>{t(L.one)}</span>
          {order.partner_ref && <span>{t(L.ref)}: <b className="text-ink">{order.partner_ref}</b></span>}<span>{formatDate(order.date_order, true)}</span>
          {order.supply_order && <Link className="font-semibold text-brand-700 hover:underline" href={`/orders/${order.supply_order.id}`}>{order.supply_order.name}</Link>}</span>}
      />
      <TradeWorkspace order={order} can={[...user.permissions]} warehouses={warehouses.ok ? warehouses.data : []} />
    </>
  );
}

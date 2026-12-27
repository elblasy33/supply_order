import Link from "next/link";
import type { Permission } from "@/lib/permissions";
import type { PickingSummary } from "@/lib/types";

type Props = { picking: PickingSummary; perms: { has: (p: Permission) => boolean } };
const ref = (name: string, href: string | null) => href
  ? <Link href={href} className="tap whitespace-nowrap font-bold text-brand-700 hover:underline">{name}</Link>
  : <b className="whitespace-nowrap text-ink">{name}</b>;

/** The sales or purchase order of a transfer: a link for who may open it, its number for everybody else. */
export function TradeRef({ picking: p, perms }: Props) {
  return <>
    {p.sale_order && ref(p.sale_order.name, perms.has("sales.view") ? `/sales/${p.sale_order.id}` : null)}
    {p.purchase_order && ref(p.purchase_order.name, perms.has("purchases.view") ? `/purchases/${p.purchase_order.id}` : null)}
  </>;
}

export function SupplyRef({ picking: p, perms }: Props) {
  return p.supply_order ? ref(p.supply_order.name, perms.has("orders.view") ? `/orders/${p.supply_order.id}` : null) : null;
}

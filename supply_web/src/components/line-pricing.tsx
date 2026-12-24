"use client";

import { useEffect, useRef } from "react";
import { priceQuote } from "@/app/actions/orders";
import type { Product, Uom } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

type Row = { product: Product; qty: string; uom?: Uom; priceEdited?: boolean };
export type RowQuote = { price?: string; disc?: string; available?: number };
const keyOf = (r: Row) => `${r.product.id}:${r.uom?.id ?? 0}:${Number(r.qty) || 0}`;
const num = (v: number) => String(Math.round(v * 10000) / 10000);

/**
 * Keeps the rows of a new document in step with Odoo: the price this partner gets for that quantity and unit
 * (pricelist, or the vendor's price), and what the chosen warehouse has. A price typed by the user is never touched.
 */
export function useLineQuotes<R extends Row>({ kind, partnerId, warehouseId, rows, apply }: {
  kind: "sale" | "purchase"; partnerId?: number; warehouseId?: number; rows: R[]; apply: (quoteOf: (r: R) => RowQuote | undefined) => void;
}) {
  const applyRef = useRef(apply);
  const rowsRef = useRef(rows);
  useEffect(() => { applyRef.current = apply; rowsRef.current = rows; });
  const signature = [kind, partnerId ?? "", warehouseId ?? "", ...rows.map(keyOf)].join("|");
  useEffect(() => {
    const asked = rowsRef.current;
    if (!asked.length || (!partnerId && !warehouseId)) return;
    let live = true;
    const timer = setTimeout(async () => {
      const res = await priceQuote({
        kind, partner_id: partnerId, warehouse_id: warehouseId,
        items: asked.map((r) => ({ product_id: r.product.id, uom_id: r.uom?.id, quantity: Number(r.qty) > 0 ? Number(r.qty) : 1 })),
      });
      if (!live || !res.ok) return; // the prices already shown stay
      const map = new Map(asked.map((r, i) => [keyOf(r), res.data[i]]));
      applyRef.current((r) => {
        const q = map.get(keyOf(r));
        if (!q) return undefined;
        return {
          available: q.available ?? undefined,
          ...(partnerId && !r.priceEdited && q.price_unit !== null ? { price: num(q.price_unit), disc: num(q.discount ?? 0) } : {}),
        };
      });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** "Only 5 there": the row asks for more than the warehouse has free (all rows of the item together). */
export function StockNote<R extends Row & { available?: number }>({ row, rows }: { row: R; rows: R[] }) {
  const t = useT();
  if (row.available === undefined || row.product.storable === false) return null;
  const wanted = rows.filter((r) => r.product.id === row.product.id).reduce((s, r) => s + (Number(r.qty) || 0) * (r.uom?.ratio ?? 1), 0);
  if (wanted <= row.available + 1e-9) return null;
  return <p className="text-xs font-semibold text-warn">{t("المتاح في المخزن")} <span className="num">{num(Math.max(0, row.available))}</span> {row.product.uom}</p>;
}

import type { Product, Uom } from "@/lib/types";
import { normalizeGtin, parseGs1 } from "./gs1";

const same = (a: string | undefined, b: string) =>
  !!a && (a === b || (/^\d+$/.test(a) && /^\d+$/.test(b) && normalizeGtin(a) === normalizeGtin(b)));

/** What to search Odoo for when `raw` was scanned: the bare item number of a GS1 code, else the code itself. */
export const scanQuery = (raw: string) => { const g = parseGs1(raw); return g ? normalizeGtin(g.gtin) : raw; };

export const baseUnit = (p: Product): Uom | undefined => p.uoms?.find((u) => u.id === p.uom_id) ?? p.uoms?.[0];

/**
 * The item a scanned code stands for, and the unit scanned: its own barcode is one of its unit, the barcode of
 * a packaging (carton, box…) is one of that packaging. An internal code counts when only one item has it.
 */
export function matchProduct<T extends Product>(items: T[], raw: string): { product: T; uom?: Uom } | null {
  const code = parseGs1(raw)?.gtin ?? raw;
  const own = items.filter((p) => same(p.barcode, code));
  if (own.length === 1) return { product: own[0], uom: baseUnit(own[0]) };
  if (own.length > 1) return null;
  for (const p of items) {
    const pack = p.barcodes?.find((b) => same(b.barcode, code));
    if (pack) return { product: p, uom: p.uoms?.find((u) => u.id === pack.uom_id) ?? { id: pack.uom_id, name: pack.uom, ratio: pack.ratio } };
  }
  const byCode = items.filter((p) => p.code === raw);
  return byCode.length === 1 ? { product: byCode[0], uom: baseUnit(byCode[0]) } : null;
}

type UnitRow = { product: { id: number }; qty: string; uom?: Uom };
/**
 * Where one more scanned `uom` goes: the row already in that unit; else a row whose unit takes it as a whole number
 * (a carton = 12 pieces); else nowhere (-1): the scan gets its own row, a piece never becomes a carton.
 */
export function scanTarget<R extends UnitRow>(rows: R[], productId: number, uom: Uom | undefined, eligible: (r: R) => boolean = () => true): { index: number; add: number } {
  const mine = (r: R) => r.product.id === productId && eligible(r);
  const exact = rows.findIndex((r) => mine(r) && (r.uom?.id ?? 0) === (uom?.id ?? 0));
  if (exact >= 0) return { index: exact, add: 1 };
  if (uom) for (const [i, r] of rows.entries()) {
    if (!mine(r) || !r.uom?.ratio) continue;
    const n = uom.ratio / r.uom.ratio;
    if (n >= 1 && Math.abs(n - Math.round(n)) < 1e-6) return { index: i, add: Math.round(n) };
  }
  return { index: -1, add: 1 };
}
export const plus = (qty: string, n: number) => String(Math.round(((Number(qty) || 0) + n) * 10000) / 10000);

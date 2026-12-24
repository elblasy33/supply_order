import { normalizeGtin, parseGs1 } from "./gs1";

/**
 * Counting logic of the transfer screen, free of React and of the network: every scan is applied on the
 * device at once (no round trip), and the counts are saved with the transfer. Pure functions, unit tested.
 */
export type CountMove = {
  id: number;
  name: string;
  barcode: string;
  code: string;
  tracking: "none" | "lot" | "serial";
  autoLot: boolean;
  demand: number;
  /** how many pieces (the item's own unit) one counted unit is */
  uomRatio?: number;
  /** barcodes of its cartons and boxes, and how many pieces each holds */
  packs?: { barcode: string; ratio: number }[];
};
export type CountEntry = { lot: string; qty: string };
export type CountRow = { moveId: number; tracked: boolean; qty: string; entries: CountEntry[] };

export type ScanOutcome =
  | { kind: "counted"; moveId: number; name: string; total: number; demand: number; lot?: string }
  | { kind: "need_lot"; moveId: number; name: string }
  | { kind: "duplicate_serial"; moveId: number; name: string; lot: string }
  | { kind: "fraction"; moveId: number; name: string }
  | { kind: "no_item_for_lot"; code: string }
  | { kind: "unknown"; code: string };

export type ScanState = { rows: CountRow[]; current: number | null; waiting?: { moveId: number; add: number } };

const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? 0 : Number(v));
const fmt = (n: number) => String(Math.round(n * 10000) / 10000);
export const rowTotal = (r: CountRow) => (r.tracked ? r.entries.reduce((s, e) => s + num(e.qty), 0) : num(r.qty));

const sameCode = (a: string, b: string) => !!a && !!b && (a === b || (/^\d+$/.test(a) && /^\d+$/.test(b) && normalizeGtin(a) === normalizeGtin(b)));
const matches = (m: CountMove, code: string) => sameCode(m.barcode, code) || sameCode(m.code, code);

/** The move a code belongs to and how much one scan of it adds, in the unit being counted: a carton adds its pieces. */
function findMove(state: ScanState, moves: CountMove[], code: string): { move: CountMove; add: number } | null {
  // the same item can be on two lines: the first that still misses something, else the first
  const pick = (list: CountMove[]) => list.find((m) => rowTotal(state.rows.find((r) => r.moveId === m.id)!) < m.demand - 1e-9) ?? list[0];
  const own = moves.filter((m) => matches(m, code));
  if (own.length) { const move = pick(own); return { move, add: 1 / (move.uomRatio ?? 1) }; }
  const ratioOf = (m: CountMove) => m.packs?.find((x) => sameCode(x.barcode, code))?.ratio;
  const packed = moves.filter((m) => ratioOf(m));
  if (packed.length) { const move = pick(packed); return { move, add: ratioOf(move)! / (move.uomRatio ?? 1) }; }
  return null;
}
/** Odoo keeps two decimals: a third of a carton cannot be recorded by a scan. */
const recordable = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

function addUnit(rows: CountRow[], move: CountMove, lot: string | null, add: number): { rows: CountRow[]; dupSerial: boolean } {
  let dup = false;
  const next = rows.map((r) => {
    if (r.moveId !== move.id) return r;
    if (!r.tracked) return { ...r, qty: fmt(num(r.qty) + add) };
    const i = r.entries.findIndex((e) => e.lot === (lot ?? ""));
    if (i >= 0) {
      if (move.tracking === "serial" && lot && num(r.entries[i].qty) > 0) { dup = true; return r; }
      return { ...r, entries: r.entries.map((e, j) => (j === i ? { ...e, qty: fmt(num(e.qty) + add) } : e)) };
    }
    return { ...r, entries: [...r.entries, { lot: lot ?? "", qty: fmt(add) }] };
  });
  return { rows: next, dupSerial: dup };
}

/** Applies one scanned code: an item or packaging barcode, a lot / serial number, or a GS1 code carrying both. */
export function applyScan(state: ScanState, moves: CountMove[], rawCode: string): { state: ScanState; outcome: ScanOutcome } {
  const code = rawCode.trim();
  const count = (move: CountMove, lot: string | null, added: number): { state: ScanState; outcome: ScanOutcome } => {
    const add = move.tracking === "serial" ? 1 : added;
    if (!recordable(add)) return { state, outcome: { kind: "fraction", moveId: move.id, name: move.name } };
    const r = addUnit(state.rows, move, lot, add);
    if (r.dupSerial) return { state, outcome: { kind: "duplicate_serial", moveId: move.id, name: move.name, lot: lot! } };
    return {
      state: { rows: r.rows, current: move.tracking !== "none" ? move.id : state.current },
      outcome: { kind: "counted", moveId: move.id, name: move.name, total: Number(fmt(rowTotal(r.rows.find((x) => x.moveId === move.id)!))), demand: move.demand, lot: lot ?? undefined },
    };
  };
  // the quantity of a scanned carton waits for the lot number that follows
  const needLot = (move: CountMove, add: number): { state: ScanState; outcome: ScanOutcome } => ({
    state: { ...state, current: move.id, waiting: { moveId: move.id, add } }, outcome: { kind: "need_lot", moveId: move.id, name: move.name },
  });
  const addFor = (move: CountMove) => (state.waiting?.moveId === move.id ? state.waiting.add : 1 / (move.uomRatio ?? 1));

  // 1. GS1: item + lot in one scan
  const gs1 = parseGs1(code);
  if (gs1) {
    const hit = findMove(state, moves, gs1.gtin);
    if (hit) {
      if (hit.move.tracking === "none") return count(hit.move, null, hit.add);
      const lot = hit.move.tracking === "serial" ? gs1.serial ?? gs1.lot : gs1.lot;
      return lot ? count(hit.move, lot, hit.add) : needLot(hit.move, hit.add);
    }
  }

  // 2. an item or packaging barcode (a lot numbered by Odoo is counted by its item)
  const hit = findMove(state, moves, code);
  if (hit) return hit.move.tracking === "none" || hit.move.autoLot ? count(hit.move, null, hit.add) : needLot(hit.move, hit.add);

  // 3. a lot / serial already on the count: one more unit of it
  const holders = state.rows.filter((r) => r.tracked && r.entries.some((e) => e.lot === code));
  const holder = holders.find((r) => r.moveId === state.current) ?? holders[0];
  if (holder) { const move = moves.find((m) => m.id === holder.moveId)!; return count(move, code, addFor(move)); }

  // 4. a new lot / serial: it belongs to the item scanned last, or to the only tracked item
  const tracked = moves.filter((m) => m.tracking !== "none");
  const target = tracked.find((m) => m.id === state.current) ?? (tracked.length === 1 ? tracked[0] : undefined);
  if (target) return count(target, code, addFor(target));
  return { state, outcome: tracked.length ? { kind: "no_item_for_lot", code } : { kind: "unknown", code } };
}

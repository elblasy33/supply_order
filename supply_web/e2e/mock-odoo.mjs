// A stand-in for Odoo's `supply.api` (same envelope and shapes as docs/API_CONTRACT.yaml), used to test the UI
// without an Odoo server:  node e2e/mock-odoo.mjs  (port 8070, key "test-key").
import http from "node:http";

const KEY = "test-key";
const KEY_NO_USER = "no-user-key"; // valid key whose user is not the configured integration user
const PORT = Number(process.env.MOCK_PORT ?? 8070);
const products = [
  { id: 1, name: "شيبس حار", barcode: "6221000000010", tracking: "none", uom: "وحدة", code: "CH-H", sale_price: 10, cost: 6 },
  { id: 2, name: "شيبس جبنة", barcode: "6221000000027", tracking: "none", uom: "وحدة", code: "CH-C", sale_price: 10, cost: 6 },
  { id: 3, name: "عصير برتقال 1 لتر", barcode: "6221000000034", tracking: "lot", uom: "وحدة", code: "JU-O", sale_price: 25, cost: 18 },
  { id: 4, name: "ملح 1 كجم", barcode: "6221000000041", tracking: "none", uom: "كجم", code: "SA-1", sale_price: 5, cost: 3 },
];
const partners = [
  { id: 10, name: "شركة النور للتجارة", ref: "C-001", phone: "0100000001" },
  { id: 11, name: "مورد الأمل", ref: "V-001", phone: "0100000002" },
];
const UOMS = { "وحدة": [{ id: 1, name: "وحدة", ratio: 1 }, { id: 2, name: "كرتونة 12", ratio: 12 }], "كجم": [{ id: 3, name: "كجم", ratio: 1 }, { id: 4, name: "جرام", ratio: 0.001 }] };
for (const p of products) { p.uoms = UOMS[p.uom]; p.uom_id = p.uoms[0].id; p.barcodes = []; }
for (const p of products.slice(0, 3)) p.barcodes = [{ barcode: `1${p.barcode}`, uom_id: 2, uom: "كرتونة 12", ratio: 12 }]; // the carton's own barcode
const STOCK = { 1: { 1: 120, 2: 80, 3: 40, 4: 900 }, 2: { 1: 5 } }; // warehouse → item → free
const free = (w, p) => (w ? STOCK[w]?.[p] ?? 0 : 200);
/** Partner 10 has a price list: salt costs less from 100 on, and cheese chips have 10% off. */
const quoteOf = (kind, partnerId, p, uomId, qty) => {
  const ratio = (p.uoms.find((u) => u.id === uomId) ?? p.uoms[0]).ratio;
  if (kind === "purchase") return { price_unit: p.cost * ratio, discount: 0 };
  const cheap = partnerId === 10 && p.id === 4 && qty * ratio >= 100;
  return { price_unit: (cheap ? 4.5 : p.sale_price) * ratio, discount: partnerId === 10 && p.id === 2 ? 10 : 0 };
};
const whRef = (id) => { if (!id) throw new Err("validation_error", "اختر المخزن.", "warehouse_id"); const w = warehouses.find((x) => x.id === id); return { id: w.id, name: w.name }; };
products[0].name_en = "Hot Chips";
const P = (id) => { const { sale_price: _s, cost: _c, name_en: _n, ...p } = products.find((x) => x.id === id); return p; };
let seq = 100, lineSeq = 1000;
const orders = new Map();
const seen = new Map(); // idempotency
const users = new Map();
const calls = [];

function line(o, p, qty, price, extra = {}) {
  const l = { id: ++lineSeq, line_no: o.lines.length + 1, product: P(p), requested_product: P(p), substitution_reason: "",
    origin: o.state === "draft" ? "requested" : "added", note: "", qty_initial: 0, qty_requested: qty, qty_change: 0, qty_done: 0,
    qty_invoiced: 0, qty_unplanned: qty, uom: "وحدة", uom_id: 1, price_unit: price, discount: 0, taxes: [], invoice_group: "", lot: null,
    lot_name: "", subtotal: qty * price, ...extra };
  o.lines.push(l);
  return l;
}
function recompute(o) {
  for (const l of o.lines) {
    l.subtotal = l.qty_requested * l.price_unit * (1 - l.discount / 100);
    l.taxes = o.with_taxes ? ["ضريبة 14%"] : [];
    l.qty_change = o.state === "draft" ? 0 : l.qty_requested - l.qty_initial;
    l.qty_unplanned = l.qty_requested - l.planned_qty_hidden_or_0;
  }
  o.amount_untaxed = o.lines.reduce((s, l) => s + l.subtotal, 0);
  o.amount_tax = o.with_taxes ? Math.round(o.amount_untaxed * 14) / 100 : 0;
  o.amount_total = o.amount_untaxed + o.amount_tax;
  o.line_count = o.lines.length;
  const done = o.lines.reduce((s, l) => s + l.qty_done, 0), want = o.lines.reduce((s, l) => s + l.qty_requested, 0);
  o.fulfillment_state = done === 0 ? "none" : done >= want ? "done" : "partial";
  const invd = o.lines.reduce((s, l) => s + l.qty_invoiced, 0);
  o.invoice_state = done > invd ? "to_invoice" : invd >= want && want > 0 ? "invoiced" : "nothing";
  o.uninvoiced_lines = o.lines.filter((l) => l.qty_done > l.qty_invoiced).length;
  o.uninvoiced_amount = o.lines.reduce((s, l) => s + Math.max(0, l.qty_done - l.qty_invoiced) * l.price_unit * (1 - l.discount / 100), 0);
  const a = ["print"];
  if (o.state === "closed") a.push("reopen");
  if (o.state === "draft") a.push("edit", "add_line", "confirm", "cancel");
  if (o.state === "confirmed") { a.push("edit", "add_line", "substitute", "close", "cancel");
    if (o.lines.some((l) => l.qty_unplanned > 0)) a.push("prepare_transfer");
    if (done > invd) a.push("create_invoice"); }
  if (o.state === "cancel") a.push("reset_draft");
  if (["confirmed", "closed"].includes(o.state) && done > 0) a.push("return");
  if (["confirmed", "closed"].includes(o.state) && invd > done) a.push("create_credit_note");
  if (["draft", "confirmed"].includes(o.state) && !o.documents.some((d) => d.model !== "stock.picking")) a.push("set_taxes");
  if (["draft", "confirmed"].includes(o.state)) a.push(o.order_type === "sale" ? "create_sale_order" : "create_purchase_order");
  o.allowed_actions = a;
}
function newOrder(body, state = "draft") {
  const id = ++seq;
  const o = { id, name: `SUP/2026/${String(id).padStart(5, "0")}`, supply_ref: body.supply_ref ?? "", order_type: body.order_type, state,
    fulfillment_state: "none", invoice_state: "nothing", partner: partners.find((p) => p.id === body.partner_id) ?? partners[0],
    currency: "EGP", date_order: new Date().toISOString().replace(/\.\d+Z/, "Z"), amount_untaxed: 0, amount_tax: 0, amount_total: 0,
    note: body.note ?? "", line_count: 0, linked_supply_id: null, with_taxes: !!body.with_taxes, warehouse: body.warehouse_id ? whRef(body.warehouse_id) : null, lines: [], documents: [], change_log: [], allowed_actions: [], grouping_warning: "" };
  for (const l of body.lines ?? []) line(o, l.product_id, l.qty_requested, l.price_unit ?? products.find((p) => p.id === l.product_id).sale_price, { note: l.note ?? "", discount: l.discount ?? 0, ...(l.uom_id ? unitOf(l.product_id, l.uom_id) : {}) });
  for (const l of o.lines) l.planned_qty_hidden_or_0 = 0;
  orders.set(id, o);
  recompute(o);
  return o;
}
function unitOf(productId, uomId) { const u = products.find((p) => p.id === productId).uoms.find((x) => x.id === uomId); if (!u) throw new Err("validation_error", "وحدة غير مناسبة.", "uom_id"); return { uom: u.name, uom_id: u.id }; }
const clean = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === "planned_qty_hidden_or_0" ? undefined : v)));
const summary = (o) => { const c = clean(o); for (const k of ["lines", "documents", "change_log", "allowed_actions", "grouping_warning"]) delete c[k]; return c; };
const log = (o, type, item, old, nw, reason, user) => o.change_log.unshift({ date: new Date().toISOString(), type, item, old, new: nw, reason: reason ?? "", user: "Integration", app_user: user ?? "" });
class Err extends Error { constructor(code, message, field) { super(message); this.code = code; this.field = field; } }

const seed = newOrder({ partner_id: 10, order_type: "sale", supply_ref: "11100", lines: [{ product_id: 1, qty_requested: 40, price_unit: 10 }, { product_id: 2, qty_requested: 60, price_unit: 10 }] });
seed.state = "confirmed"; seed.lines.forEach((l) => { l.qty_initial = l.qty_requested; l.planned_qty_hidden_or_0 = 0; }); recompute(seed);
const seed2 = newOrder({ partner_id: 11, order_type: "purchase", supply_ref: "PO-77", lines: [{ product_id: 4, qty_requested: 200, price_unit: 3 }] });
void seed2;


const pickings = new Map();
function makePicking(o, items, backorderOf = null) {
  const id = ++seq;
  const kind = o.order_type === "sale" ? "delivery" : "receipt";
  const p = { id, name: `WH/${kind === "delivery" ? "OUT" : "IN"}/${String(id).padStart(5, "0")}`, state: "assigned", kind, order: o,
    partner: o.partner, origin: o.name, scheduled_date: new Date().toISOString(), date_done: null, backorder_of: backorderOf,
    moves: items.map(({ l, demand }) => ({ id: ++seq, line: l, line_no: l.line_no, product: l.product, uom: l.uom, uom_id: l.uom_id, uom_ratio: l.product.uoms.find((u) => u.id === l.uom_id)?.ratio ?? 1, pack: null, picked: false, demand, quantity: l.product.tracking === "none" && kind === "delivery" ? demand : 0, entries: [], state: "assigned" })) };
  pickings.set(id, p);
  return p;
}
const pEntry = (e, i) => ({ id: i + 1, quantity: e.quantity, lot_name: e.lot ? "" : e.lot_name ?? "", lot: e.lot ?? null });
const pickingData = (p, detail = true) => {
  const base = { id: p.id, name: p.name, state: p.state, kind: p.kind, partner: p.partner, origin: p.origin, scheduled_date: p.scheduled_date, date_done: p.date_done,
    sale_order: p.kind === "delivery" ? { id: 501, name: "S00501" } : null, purchase_order: p.kind === "receipt" ? { id: 601, name: "P00601" } : null,
    supply_order: p.order.id ? { id: p.order.id, name: p.order.name, supply_ref: p.order.supply_ref } : null, backorder_of: p.backorder_of ? { id: p.backorder_of.id, name: p.backorder_of.name } : null, move_count: p.moves.length,
    from: p.from, to: p.to };
  if (!detail) return base;
  const open = p.state === "assigned";
  return { ...base, moves: p.moves.map((m) => ({ id: m.id, line_no: m.line_no, note: "", state: m.state, product: m.product, uom: m.uom, uom_id: m.uom_id, uom_ratio: m.uom_ratio, pack: m.pack, demand: m.demand, quantity: m.quantity,
      picked: m.picked, entries: m.entries.map(pEntry), auto_lot: false, supply_line_id: m.line.id })),
    backorders: [...pickings.values()].filter((b) => b.backorder_of?.id === p.id).map((b) => ({ id: b.id, name: b.name, state: b.state })),
    can_edit: open, can_validate: open, can_cancel: open, can_return: p.state === "done" && p.moves.some((m) => m.quantity - (m.returned ?? 0) > 0) };
};
const getPicking = (id) => { const p = pickings.get(id); if (!p) throw new Err("not_found", "السجل لم يعد موجوداً.", "id"); return p; };
const syncDoc = (p) => { const d = p.order.documents.find((x) => x.id === p.id); if (d) d.state = p.state; };
const openPicking = (id) => { const p = getPicking(id); if (p.state !== "assigned") throw new Err("user_error", `هذا الإذن ${p.state}: لا يمكن تغيير كمياته.`); return p; };
const setEntries = (m, entries) => {
  m.entries = entries.filter((e) => e.quantity > 0).map((e) => ({ quantity: e.quantity, lot_name: e.lot_name ?? "", lot: null }));
  m.quantity = m.entries.reduce((s, e) => s + e.quantity, 0);
  m.picked = m.quantity > 0;
};
const LANGS = ["en_US", "ar_SY"]; // note: no ar_001, like the Odoo that reported the bug
const SUITE = ["document_enhancement", "supply_order", "product_tracking_plus", "smart_alerts", "invoice_customization", "discounts_rebates", "smart_reconciliation", "supply_api"];
const rnd = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
function dashboard(b) {
  const days = Math.max(1, Math.min(Number(b.days) || 30, 366));
  const gran = days <= 35 ? "day" : days <= 120 ? "week" : "month";
  const r = rnd(days);
  const n = gran === "day" ? days : gran === "week" ? Math.ceil(days / 7) : Math.ceil(days / 30);
  const start = new Date(Date.UTC(2026, 10, 4)); // 2026-11-04
  const at = (i) => { const d = new Date(start); d.setUTCDate(d.getUTCDate() - (n - 1 - i) * (gran === "day" ? 1 : gran === "week" ? 7 : 30)); return d.toISOString().slice(0, 10); };
  const series = Array.from({ length: n }, (_, i) => ({ date: at(i), sale: Math.round(r() * 9000 + 800), purchase: Math.round(r() * 6000 + 300), count: Math.round(r() * 7 + 1) }));
  const out = { period: { days, start: at(0), end: at(n - 1), granularity: gran }, currency: "EGP", sections: b.sections ?? ["orders", "warehouse", "expiry", "rebates"] };
  const want = (k) => !b.sections || b.sections.includes(k);
  const sum = (k) => series.reduce((s, x) => s + x[k], 0);
  if (want("orders")) out.orders = {
    kpis: { orders: { value: sum("count"), previous: Math.round(sum("count") * 0.86) }, value: { value: sum("sale") + sum("purchase"), previous: Math.round((sum("sale") + sum("purchase")) * 1.12), sale: sum("sale"), purchase: sum("purchase") },
      fill_rate: { value: 87.4, previous: 82.1 }, changed_share: { value: 18.5 }, to_confirm: 3, to_invoice: 2 },
    series, status: { draft: 4, confirmed: 22, closed: 9, cancel: 2 },
    funnel: [{ key: "confirmed", count: 31 }, { key: "moving", count: 27 }, { key: "delivered", count: 19 }, { key: "invoiced", count: 14 }],
    top_items: { sale: products.slice(0, 4).map((p, i) => ({ product: { id: p.id, name: p.name }, requested: 900 - i * 220, done: 780 - i * 230 })), purchase: products.slice(1, 4).map((p, i) => ({ product: { id: p.id, name: p.name }, requested: 500 - i * 120, done: 500 - i * 190 })) },
    top_partners: { sale: partners.slice(0, 1).map((p) => ({ partner: p, amount: 48200, orders: 12 })), purchase: partners.slice(1).map((p) => ({ partner: p, amount: 21300, orders: 6 })) },
    changes: { by_type: { qty: 14, add: 9, substitute: 5, price: 3, remove: 2 }, total: 33 },
  };
  if (want("warehouse")) out.warehouse = {
    series: series.map((x) => ({ date: x.date, delivery: Math.round(r() * 5), receipt: Math.round(r() * 3) })),
    heat: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (h >= 8 && h <= 16 && d !== 4 ? Math.round(r() * 6) : r() > 0.9 ? 1 : 0))),
    totals: { delivery: 41, receipt: 17, units: { delivery: 3120, receipt: 1480 } }, ready: { delivery: 2, receipt: 1 },
  };
  if (want("expiry")) out.expiry = { buckets: [{ key: "expired", lots: 2, qty: 24 }, { key: "d7", lots: 3, qty: 180 }, { key: "d30", lots: 5, qty: 640 }, { key: "d60", lots: 4, qty: 910 }] };
  if (want("rebates")) out.rebates = { by_state: { draft: 1200, confirmed: 800, settled: 3500 }, open_by_kind: { sale: 1500, purchase: 500 } };
  for (const [k, kind] of [["sales", "sale"], ["purchases", "purchase"]]) if (want(k) && b.sections) out[k] = { orders: { value: 14, previous: 11 }, value: { value: kind === "sale" ? 32500 : 18400, previous: 30000 }, to_confirm: [...trades.values()].filter((o) => o.kind === kind && o.state === "draft").length, to_invoice: 0 };
  if (b.sections?.includes("customer_invoices")) out.customer_invoices = { overdue: 3, overdue_amount: 4200, drafts: 1 };
  if (b.sections?.includes("vendor_invoices")) out.vendor_invoices = { overdue: 0, overdue_amount: 0, drafts: 0 };
  for (const [k, kind] of [["salesreturn", "sale"], ["purchasereturn", "purchase"]]) if (b.sections?.includes(k)) out[k] = { drafts: [...returns.values()].filter((d) => d.kind === kind && d.state === "draft").length };
  for (const [k, kind] of [["predelivery", "delivery"], ["prereceipt", "receipt"]]) if (b.sections?.includes(k)) out[k] = { drafts: [...advances.values()].filter((d) => d.kind === kind && d.state === "draft").length, validated: 2, amount: 900 };
  return out;
}
const invoices = new Map();
const warehouses = [{ id: 1, name: "المخزن الرئيسي", code: "WH", location: { id: 8, name: "WH/Stock" } }, { id: 2, name: "فرع الإسكندرية", code: "ALX", location: { id: 18, name: "ALX/Stock" } }];
const workflow = { auto_delivery: false, auto_receipt: false, auto_invoice: false, auto_post_invoice: false };
const invoiceData = (i, detail = true) => {
  const amount = i.lines.reduce((s, l) => s + l.subtotal, 0);
  const base = { id: i.doc.id, name: i.doc.name, kind: i.doc.kind, state: i.doc.state === "draft" ? "draft" : "posted", payment_state: !i.paid ? "not_paid" : i.paid >= amount ? "paid" : "partial", partner: i.order.partner,
    date: "2026-11-29", due: "2026-12-29", ref: "", origin: i.order.name, currency: "EGP", amount_untaxed: amount, amount_tax: 0, amount_total: amount, amount_residual: amount - (i.paid ?? 0),
    supply_order: { id: i.order.id, name: i.order.name } };
  return detail ? { ...base, lines: i.lines, narration: "" } : base;
};
const trades = new Map();
function tradeData(o) {
  const lines = o.lines.map((l) => ({ ...l, subtotal: l.quantity * l.price_unit * (1 - l.discount / 100), total: l.quantity * l.price_unit, taxes: o.with_taxes ? ["ضريبة 14%"] : [] }));
  const untaxed = lines.reduce((s, l) => s + l.subtotal, 0), tax = o.with_taxes ? Math.round(untaxed * 14) / 100 : 0;
  const confirmed = ["sale", "purchase"].includes(o.state), draft = ["draft", "sent"].includes(o.state);
  const moved = lines.some((l) => l.qty_moved > 0);
  const a = ["print"];
  if (draft) a.push("edit", "add_line", "remove_line", "confirm", "cancel", "set_taxes");
  if (confirmed) { a.push("edit", "add_line"); if (lines.some((l) => l.qty_moved > l.qty_invoiced)) a.push("create_invoice"); if (!moved) a.push("cancel"); if (moved) a.push("return"); }
  if (o.state === "cancel") a.push("draft");
  return { id: o.id, name: o.name, kind: o.kind, state: o.state, partner: o.partner, date_order: o.date, currency: "EGP", partner_ref: o.partner_ref, note: o.note, warehouse: o.warehouse,
    amount_untaxed: untaxed, amount_tax: tax, amount_total: untaxed + tax, invoice_status: lines.some((l) => l.qty_moved > l.qty_invoiced) ? "to invoice" : confirmed ? "invoiced" : "no",
    move_status: lines.every((l) => l.qty_moved >= l.quantity) ? "full" : moved ? "partial" : "pending", with_taxes: o.with_taxes, locked: false, supply_order: null,
    line_count: lines.length, lines, pickings: o.pickings, invoices: o.invoices, allowed_actions: a };
}
const tradeGet = (b) => { const o = trades.get(b.id ?? b.order_id); if (!o) throw new Err("not_found", "السجل لم يعد موجوداً."); return o; };
const tradeLine = (b) => { for (const o of trades.values()) { const l = o.lines.find((x) => x.id === b.line_id); if (l) return [o, l]; } throw new Err("not_found", "السطر غير موجود."); };
const newTradeLine = (l) => { const p = products.find((x) => x.id === l.product_id); const u = l.uom_id ? unitOf(p.id, l.uom_id) : { uom: p.uom, uom_id: p.uom_id };
  return { id: ++lineSeq, product: P(p.id), note: "", lot: null, lot_name: "", quantity: l.quantity, ...u, qty_moved: 0, qty_invoiced: 0, price_unit: l.price_unit ?? p.sale_price, discount: l.discount ?? 0 }; };
/** Period and order of a list, as supply.api does them. */
const listed = (rows, b, date, amount = "amount_total") => {
  let d = rows.filter((r) => (!b.date_from || r[date].slice(0, 10) >= b.date_from) && (!b.date_to || r[date].slice(0, 10) <= b.date_to));
  if (b.sort === "old") d = [...d].reverse();
  if (b.sort === "high") d = [...d].sort((x, y) => y[amount] - x[amount]);
  if (b.sort === "low") d = [...d].sort((x, y) => x[amount] - y[amount]);
  const limit = Math.min(b.limit ?? 50, 200), offset = b.offset ?? 0;
  return { page: { total: d.length, offset, limit }, data: d.slice(offset, offset + limit) };
};
const handlers = {
  dashboard: (b) => dashboard(b),
  trade_search: (b) => { const d = [...trades.values()].filter((o) => o.kind === b.kind).reverse().map((o) => { const x = tradeData(o); delete x.lines; return x; }).filter((o) => (!b.state || b.state.includes(o.state)) && (!b.query || `${o.name} ${o.partner.name}`.includes(b.query))); return listed(d, b, "date_order"); },
  trade_read: (b) => tradeData(tradeGet(b)),
  trade_create: (b) => { const id = ++seq; const o = { id, kind: b.kind, name: `${b.kind === "sale" ? "S" : "P"}${String(id).padStart(5, "0")}`, state: "draft",
    partner: partners.find((p) => p.id === b.partner_id), date: new Date().toISOString(), partner_ref: b.partner_ref ?? "", note: b.note ?? "", warehouse: whRef(b.warehouse_id), with_taxes: !!b.with_taxes,
    lines: b.lines.map(newTradeLine), pickings: [], invoices: [] }; trades.set(id, o); return tradeData(o); },
  trade_update: (b) => { const o = tradeGet(b), v = b.values; if (v.warehouse_id) o.warehouse = whRef(v.warehouse_id); o.partner_ref = v.partner_ref ?? o.partner_ref; o.note = v.note ?? o.note; return tradeData(o); },
  trade_line_add: (b) => { const o = tradeGet(b); o.lines.push(newTradeLine(b.line)); return tradeData(o); },
  trade_line_update: (b) => { const [o, l] = tradeLine(b); const v = b.values; if (v.uom_id) Object.assign(l, unitOf(l.product.id, v.uom_id));
    Object.assign(l, { quantity: v.quantity ?? l.quantity, price_unit: v.price_unit ?? l.price_unit, discount: v.discount ?? l.discount }); return tradeData(o); },
  trade_line_remove: (b) => { const [o, l] = tradeLine(b); o.lines.splice(o.lines.indexOf(l), 1); return tradeData(o); },
  trade_scan: (b) => { const o = tradeGet(b); const p = products.find((x) => x.barcode === b.code || x.code === b.code);
    const lots = { "LOT-A1": 3 };
    if (p) { const l = o.lines.find((x) => x.product.id === p.id && !x.lot); if (l) l.quantity += 1; else o.lines.push(newTradeLine({ product_id: p.id, quantity: 1 }));
      return { outcome: l ? "quantity_increased" : "product_added", message: "", order: tradeData(o) }; }
    if (lots[b.code]) { const pid = lots[b.code]; const l = o.lines.find((x) => x.product.id === pid && !x.lot);
      if (l) { l.lot = { id: 1, name: b.code, expiration_date: null }; return { outcome: "lot_attached", message: "", order: tradeData(o) }; }
      const n = newTradeLine({ product_id: pid, quantity: 1 }); n.lot = { id: 1, name: b.code, expiration_date: null }; o.lines.push(n); return { outcome: "lot_added", message: "", order: tradeData(o) }; }
    return { outcome: "unknown", message: `لا يوجد شيء بالكود «${b.code}».`, order: tradeData(o) }; },
  trade_set_taxes: (b) => { const o = tradeGet(b); o.with_taxes = !!b.with_taxes; return tradeData(o); },
  trade_action: (b) => { const o = tradeGet(b);
    if (b.action === "confirm") { o.state = o.kind; const id = ++seq; o.pickings.push({ id, name: `WH/${o.kind === "sale" ? "OUT" : "IN"}/${id}`, state: "assigned", kind: o.kind === "sale" ? "delivery" : "receipt" });
      if (workflow.auto_delivery && o.kind === "sale") { o.lines.forEach((l) => (l.qty_moved = l.quantity)); o.pickings.at(-1).state = "done"; } }
    else if (b.action === "cancel") o.state = "cancel";
    else if (b.action === "draft") o.state = "draft";
    else if (b.action === "create_invoice") { o.lines.forEach((l) => (l.qty_invoiced = l.qty_moved)); o.invoices.push({ id: ++seq, name: `INV/2026/${seq}`, state: "draft", move_type: o.kind === "sale" ? "out_invoice" : "in_invoice", amount_total: 0, payment_state: "not_paid" }); }
    return tradeData(o); },
  trade_return: (b) => { const o = tradeGet(b); for (const it of b.lines) { const l = o.lines.find((x) => x.id === it.line_id); l.qty_moved -= it.quantity; }
    const id = ++seq; o.pickings.push({ id, name: `WH/RET/${id}`, state: "done", kind: o.kind === "sale" ? "receipt" : "delivery" }); return tradeData(o); },
  order_set_taxes: (b) => { const o = orders.get(b.id); if (o.documents.some((d) => d.model !== "stock.picking")) throw new Err("user_error", "لم يعد ممكناً تغيير الضرائب."); o.with_taxes = !!b.with_taxes; recompute(o); return clean(o); },
  order_return: (b) => {
    const o = orders.get(b.id);
    for (const it of b.lines) { const l = o.lines.find((x) => x.id === it.line_id); if (!l || it.quantity > l.qty_done) throw new Err("user_error", `${l?.product.name}: لا يمكن إرجاع أكثر من المنفّذ.`); l.qty_done -= it.quantity; l.planned_qty_hidden_or_0 -= it.quantity; }
    const id = ++seq; const d = { model: "stock.picking", id, name: `WH/RET/${id}`, state: "done", kind: o.order_type === "sale" ? "receipt" : "delivery" };
    o.documents.push(d); recompute(o); const r = clean(o); r.created = { model: d.model, id, name: d.name }; return r;
  },
  product_insight: (b) => { const p = products.find((x) => x.id === b.product_id); return { product: P(p.id), cost: p.cost, sale_price: p.sale_price, currency: "EGP", on_hand: 120, forecast: 95,
    vendor_prices: [{ partner: partners[1], price: p.cost - 0.5, min_qty: 50, currency: "EGP", delay: 3, date_start: null, date_end: null }],
    purchase_history: [{ order: { id: 9, name: "P00009" }, partner: partners[1], date: "2026-11-01T10:00:00Z", price_unit: p.cost, discount: 0, quantity: 100, uom: p.uom, currency: "EGP", same_partner: b.partner_id === partners[1].id }],
    sale_history: [{ order: { id: 7, name: "S00007" }, partner: partners[0], date: "2026-11-10T10:00:00Z", price_unit: p.sale_price, discount: 0, quantity: 40, uom: p.uom, currency: "EGP", same_partner: b.partner_id === partners[0].id }] }; },
  warehouse_list: () => warehouses,
  transfer_create: (b) => {
    if (b.from_warehouse_id === b.to_warehouse_id) throw new Err("validation_error", "اختر مخزنين مختلفين.", "to_warehouse_id");
    const a = warehouses.find((w) => w.id === b.from_warehouse_id), c = warehouses.find((w) => w.id === b.to_warehouse_id);
    const fake = { id: 0, name: "", partner: null, supply_ref: "", lines: [], documents: [], change_log: [], state: "confirmed", order_type: "sale" };
    const id = ++seq;
    const p = { id, name: `WH/INT/${String(id).padStart(5, "0")}`, state: "assigned", kind: "internal", order: fake, partner: null, origin: `${a.code} → ${c.code}`,
      scheduled_date: new Date().toISOString(), date_done: null, backorder_of: null, from: { id: a.location.id, name: a.location.name, warehouse: a.name }, to: { id: c.location.id, name: c.location.name, warehouse: c.name },
      moves: b.lines.map((l) => { const prod = P(l.product_id); const fl = { id: 0, qty_done: 0, planned_qty_hidden_or_0: 0 }; return { id: ++seq, line: fl, line_no: 0, product: prod, uom: prod.uom, uom_id: prod.uom_id, uom_ratio: 1, picked: false,
        ...(() => { const u = prod.uoms.find((x) => x.id === (l.uom_id ?? prod.uom_id)); return { demand: l.quantity * u.ratio, pack: u.ratio === 1 ? null : { name: u.name, ratio: u.ratio } }; })(), quantity: 0, entries: [], state: "assigned" }; }) };
    pickings.set(id, p); return pickingData(p);
  },
  invoice_search: (b) => { const d = [...invoices.values()].filter((i) => (b.kind === "vendor") === (i.doc.kind === "vendor_bill")).map((i) => invoiceData(i, false)); return { page: { total: d.length, offset: 0, limit: 25 }, data: d }; },
  invoice_read: (b) => { const i = invoices.get(b.id); if (!i) throw new Err("not_found", "السجل لم يعد موجوداً."); return invoiceData(i); },
  workflow_settings: () => ({ ...workflow }),
  workflow_settings_save: (b) => { Object.assign(workflow, b.values); return { ...workflow }; },
  info: (b, ctx) => ({ version: "20.0", major: 20, edition: "enterprise", database: "mock_db", languages: LANGS,
    modules: Object.fromEntries(SUITE.map((n) => [n, { state: "installed", version: "20.0.1.0.0" }])),
    service_user: { id: 7, login: "supply_integration", name: "Supply Integration", configured: true, is_service_user: ctx.bearer === `Bearer ${KEY}` },
    company: { id: 1, name: "Mock Co", currency: "EGP" } }),
  picking_search: (b) => {
    let list = [...pickings.values()].reverse();
    if (b.kind) list = list.filter((p) => p.kind === b.kind);
    if (b.state) list = list.filter((p) => b.state.includes(p.state));
    if (b.supply_order_id) list = list.filter((p) => p.order.id === b.supply_order_id);
    if (b.query) list = list.filter((p) => [p.name, p.origin, p.partner.name, p.order.supply_ref].join(" ").includes(b.query));
    const limit = Math.min(b.limit ?? 50, 200), offset = b.offset ?? 0;
    return { page: { total: list.length, offset, limit }, data: list.slice(offset, offset + limit).map((p) => pickingData(p, false)) };
  },
  picking_read: (b) => pickingData(getPicking(b.id)),
  picking_save: (b) => {
    const p = openPicking(b.id);
    for (const it of b.lines) {
      const m = p.moves.find((x) => x.id === it.move_id); if (!m) throw new Err("not_found", "هذا الصنف ليس على الإذن.", "move_id");
      const entries = it.entries ?? [{ quantity: it.quantity ?? 0 }];
      if (entries.some((e) => e.quantity < 0)) throw new Err("validation_error", "الكمية لا يمكن أن تكون سالبة.", "quantity");
      if (m.product.tracking === "none") { m.quantity = entries.reduce((s, e) => s + e.quantity, 0); m.picked = m.quantity > 0; m.entries = []; } else {
        if (p.kind === "delivery" && entries.some((e) => e.lot_name && !["LOT-A1", "LOT-D1"].includes(e.lot_name))) throw new Err("validation_error", `الدفعة ${entries.find((e) => e.lot_name && !["LOT-A1", "LOT-D1"].includes(e.lot_name)).lot_name} غير موجودة للصنف ${m.product.name}.`, "lot_name");
        setEntries(m, entries);
      }
    }
    return pickingData(p);
  },
  picking_scan: (b) => {
    const p = openPicking(b.id); const code = (b.code ?? "").trim(); if (!code) throw new Err("validation_error", "لم يتم مسح أي شيء.", "code");
    const m = p.moves.find((x) => x.product.barcode === code);
    if (m) { if (m.product.tracking !== "none") return { outcome: "need_lot", message: `${m.product.name} متتبَّع: امسح رقم التشغيلة.`, picking: pickingData(p) }; m.quantity += 1; return { outcome: "quantity_increased", message: "", picking: pickingData(p) }; }
    const tracked = p.moves.find((x) => x.product.tracking !== "none");
    if (tracked && p.kind === "receipt") { setEntries(tracked, [...tracked.entries.map((e) => ({ quantity: e.quantity, lot_name: e.lot_name })), { quantity: 1, lot_name: code }]); return { outcome: "new_lot_name", message: "", picking: pickingData(p) }; }
    return { outcome: "unknown", message: `لا يوجد شيء لـ "${code}" على هذا الإذن.`, picking: pickingData(p) };
  },
  picking_validate: (b) => {
    const p = openPicking(b.id);
    for (const m of p.moves) if (!m.picked) { m.quantity = 0; m.entries = []; }
    if (!p.moves.some((m) => m.quantity > 0)) throw new Err("nothing_to_do", "عُدّ صنفاً واحداً على الأقل قبل التأكيد.", "quantity");
    const short = p.moves.filter((m) => m.quantity < m.demand);
    if (short.length && !["create", "none"].includes(b.backorder)) throw new Err("validation_error", "بعض الكميات ناقصة: اختر إبقاء المتبقي (متبقٍ) أو إسقاطه.", "backorder");
    if (b.expired_demo && !b.allow_expired) throw new Err("conflict", "بعض التشغيلات منتهية الصلاحية.", "expired");
    const rest = [];
    for (const m of p.moves) {
      const l = m.line; const q = m.quantity;
      l.qty_done += q;
      if (q > m.demand) l.qty_requested = Math.max(l.qty_requested, l.qty_done);
      if (q < m.demand) { if (b.backorder === "create" && q < m.demand) rest.push({ l, demand: m.demand - q }); else l.planned_qty_hidden_or_0 -= m.demand - q; }
      m.state = q > 0 ? "done" : "cancel";
    }
    p.state = "done"; p.date_done = new Date().toISOString(); syncDoc(p);
    let created = [];
    if (rest.length) { const bo = makePicking(p.order, rest, p); p.order.documents.push({ model: "stock.picking", id: bo.id, name: bo.name, state: bo.state, kind: bo.kind }); created = [{ id: bo.id, name: bo.name }]; }
    recompute(p.order);
    return { ...pickingData(p), created_backorders: created };
  },
  picking_cancel: (b) => { const p = getPicking(b.id); if (["done", "cancel"].includes(p.state)) throw new Err("user_error", `هذا الإذن ${p.state} بالفعل.`); p.state = "cancel"; p.moves.forEach((m) => { m.line.planned_qty_hidden_or_0 -= m.demand; m.state = "cancel"; }); syncDoc(p); recompute(p.order); return pickingData(p); },
  picking_return: (b) => {
    const p = getPicking(b.id); if (p.state !== "done") throw new Err("user_error", "فقط الإذن المنفّذ يمكن إرجاعه.");
    for (const it of b.lines ?? []) { const m = p.moves.find((x) => x.id === it.move_id); const left = m.quantity - (m.returned ?? 0);
      if (it.quantity > left) throw new Err("validation_error", `${m.product.name}: يمكن إرجاع ${left} فقط.`, "quantity");
      m.returned = (m.returned ?? 0) + it.quantity; m.line.qty_done -= it.quantity; m.line.planned_qty_hidden_or_0 -= it.quantity; }
    recompute(p.order);
    return { ...pickingData(p), return_picking: { id: ++seq, name: `WH/RET/${seq}` } };
  },
  whoami: (b, ctx) => ({ service_user: true, app_user: ctx.ext ? { id: ctx.ext.id, name: ctx.ext.name, login: ctx.ext.login, role: "manager" } : null, operations: [], company: { id: 1, name: "Mock Co", currency: "EGP" } }),
  ext_user_sync: (b) => { const u = users.get(b.login) ?? { id: users.size + 1, login: b.login }; Object.assign(u, { name: b.name, role: b.role, active: b.active }); users.set(b.login, u); return { id: u.id, login: u.login, name: u.name, role: u.role, active: u.active }; },
  order_search: (b) => {
    let list = [...orders.values()].reverse();
    if (b.query) list = list.filter((o) => [o.name, o.supply_ref, o.partner.name, ...o.lines.map((l) => l.product.name)].join(" ").includes(b.query));
    if (b.state) list = list.filter((o) => b.state.includes(o.state));
    if (b.order_type) list = list.filter((o) => o.order_type === b.order_type);
    if (b.invoice_state) list = list.filter((o) => o.invoice_state === b.invoice_state);
    return listed(list.map(summary), b, "date_order");
  },
  order_read: (b) => { const o = orders.get(b.id); if (!o) throw new Err("not_found", "السجل لم يعد موجوداً.", "id"); return clean(o); },
  order_create: (b) => { if (!b.partner_id) throw new Err("validation_error", "partner_id مطلوب"); whRef(b.warehouse_id); return clean(newOrder(b)); },
  order_update: (b) => { const o = orders.get(b.id), v = b.values; if (v.warehouse_id) o.warehouse = whRef(v.warehouse_id); o.supply_ref = v.supply_ref ?? o.supply_ref; o.note = v.note ?? o.note; return clean(o); },
  price_quote: (b) => b.items.map((i) => { const p = products.find((x) => x.id === i.product_id); return { ...quoteOf(b.kind, b.partner_id, p, i.uom_id, i.quantity ?? 1), product_id: p.id, uom_id: i.uom_id ?? p.uom_id, available: b.warehouse_id ? free(b.warehouse_id, p.id) : null }; }),
  order_action: (b, ctx) => {
    const o = orders.get(b.id); if (!o) throw new Err("not_found", "السجل لم يعد موجوداً.");
    const a = b.action;
    if (a === "confirm") { if (!o.lines.length) throw new Err("user_error", "أضف سطراً واحداً على الأقل قبل التأكيد."); o.state = "confirmed"; o.lines.forEach((l) => (l.qty_initial = l.qty_requested)); }
    else if (a === "cancel") o.state = "cancel";
    else if (a === "reset_draft") o.state = "draft";
    else if (a === "close") o.state = "closed";
    else if (a === "reopen") { if (!b.reason) throw new Err("user_error", "اكتب سبب إعادة فتح الأمر."); o.state = "confirmed"; log(o, "reopen", "", "", "", b.reason, ctx.ext?.name); }
    else if (a === "prepare_transfer") {
      const todo = o.lines.filter((l) => l.qty_unplanned > 0);
      if (!todo.length) throw new Err("user_error", "لا شيء للتخطيط: كل الكميات لها حركات بالفعل.");
      const p = makePicking(o, todo.map((l) => ({ l, demand: l.qty_unplanned })));
      todo.forEach((l) => { l.planned_qty_hidden_or_0 = l.qty_requested - 0; });
      o.documents.push({ model: "stock.picking", id: p.id, name: p.name, state: p.state, kind: p.kind }); recompute(o);
      const r = clean(o); r.created = { model: "stock.picking", id: p.id, name: p.name }; return r;
    } else if (a === "create_invoice") {
      const todo = o.lines.filter((l) => l.qty_done > l.qty_invoiced);
      if (!todo.length) throw new Err("user_error", "لا شيء للفوترة: لا توجد كمية منفذة غير مفوترة.");
      const invLines = todo.map((l) => ({ id: ++seq, product: l.product, label: l.product.name, quantity: l.qty_done - l.qty_invoiced, uom: l.uom, price_unit: l.price_unit, discount: 0, taxes: l.taxes, subtotal: (l.qty_done - l.qty_invoiced) * l.price_unit, total: (l.qty_done - l.qty_invoiced) * l.price_unit }));
      todo.forEach((l) => (l.qty_invoiced = l.qty_done));
      const d = { model: "account.move", id: ++seq, name: `INV/2026/${seq}`, state: "draft", kind: o.order_type === "sale" ? "invoice" : "vendor_bill" };
      invoices.set(d.id, { order: o, doc: d, lines: invLines });
      o.documents.push(d); recompute(o); const r = clean(o); r.created = { model: d.model, id: d.id, name: d.name }; return r;
    } else if (a === "create_credit_note") {
      const todo = o.lines.filter((l) => l.qty_invoiced > l.qty_done);
      if (!todo.length) throw new Err("user_error", "لا شيء للإشعار الدائن.");
      todo.forEach((l) => (l.qty_invoiced = l.qty_done));
      const d = { model: "account.move", id: ++seq, name: `RINV/2026/${seq}`, state: "draft", kind: "credit_note" };
      o.documents.push(d); recompute(o); const r = clean(o); r.created = { model: d.model, id: d.id, name: d.name }; return r;
    } else if (a === "create_sale_order" || a === "create_purchase_order") {
      const d = { model: a === "create_sale_order" ? "sale.order" : "purchase.order", id: ++seq, name: `${a === "create_sale_order" ? "S" : "P"}${seq}`, state: "draft", kind: a === "create_sale_order" ? "sale" : "purchase" };
      o.documents.push(d); recompute(o); const r = clean(o); r.created = { model: d.model, id: d.id, name: d.name }; return r;
    } else throw new Err("validation_error", `Unknown action: ${a}`, "action");
    void ctx; recompute(o); return clean(o);
  },
  line_add: (b, ctx) => {
    const o = orders.get(b.order_id); const l = line(o, b.line.product_id, b.line.qty_requested, b.line.price_unit ?? 10, { note: b.line.note ?? "", ...(b.line.uom_id ? unitOf(b.line.product_id, b.line.uom_id) : {}) });
    l.planned_qty_hidden_or_0 = 0;
    if (o.state !== "draft") { l.origin = "added"; log(o, "add", l.product.name, "", String(l.qty_requested), b.reason, ctx.ext?.name); }
    recompute(o); return clean(o);
  },
  line_update: (b, ctx) => {
    const l = [...orders.values()].flatMap((o) => o.lines.map((x) => [o, x])).find(([, x]) => x.id === b.line_id); if (!l) throw new Err("not_found", "السطر غير موجود.");
    const [o, x] = l; const v = b.values ?? {};
    if (v.qty_requested !== undefined && o.state !== "draft") { if (v.qty_requested < x.qty_done) throw new Err("user_error", `${x.product.name}: تم تحريك ${x.qty_done} بالفعل، ولا يمكن أن تقل الكمية عن ذلك.`); log(o, "qty", x.product.name, String(x.qty_requested), String(v.qty_requested), b.reason, ctx.ext?.name); }
    if (v.uom_id) Object.assign(x, unitOf(x.product.id, v.uom_id));
    Object.assign(x, { qty_requested: v.qty_requested ?? x.qty_requested, price_unit: v.price_unit ?? x.price_unit, discount: v.discount ?? x.discount, note: v.note ?? x.note, invoice_group: v.invoice_group ?? x.invoice_group });
    if (b.line_no) { o.lines.splice(o.lines.indexOf(x), 1); o.lines.splice(b.line_no - 1, 0, x); o.lines.forEach((y, i) => (y.line_no = i + 1)); }
    recompute(o); return clean(o);
  },
  line_remove: (b, ctx) => { for (const o of orders.values()) { const i = o.lines.findIndex((x) => x.id === b.line_id); if (i >= 0) { if (o.lines[i].qty_done) throw new Err("user_error", "لا يمكن حذف سطر له حركات مخزون منتهية."); if (o.state !== "draft") log(o, "remove", o.lines[i].product.name, String(o.lines[i].qty_requested), "", b.reason, ctx.ext?.name); o.lines.splice(i, 1); o.lines.forEach((y, k) => (y.line_no = k + 1)); recompute(o); return clean(o); } } throw new Err("not_found", "السطر غير موجود."); },
  line_substitute: (b, ctx) => {
    if (!b.reason?.trim()) throw new Err("validation_error", "السبب مطلوب لاستبدال صنف.", "reason");
    for (const o of orders.values()) { const x = o.lines.find((y) => y.id === b.line_id); if (x) {
      if (x.qty_done >= x.qty_requested && !b.return_done) throw new Err("user_error", `تم تحريك كل كمية ${x.product.name} بالفعل. فعّل "أرجع أيضاً ما تم تحريكه بالفعل" لاستبداله.`);
      log(o, "substitute", x.product.name, x.product.name, P(b.product_id).name, b.reason, ctx.ext?.name);
      x.product = P(b.product_id); x.substitution_reason = b.reason; if (b.return_done) { x.qty_done = 0; x.planned_qty_hidden_or_0 = 0; }
      recompute(o); return clean(o); } }
    throw new Err("not_found", "السطر غير موجود.");
  },
  scan: (b, ctx) => {
    const o = orders.get(b.order_id); const code = (b.code ?? "").trim(); if (!code) throw new Err("validation_error", "لم يتم مسح أي شيء.", "code");
    const p = products.find((x) => x.barcode === code || x.code === code);
    if (!p) return { outcome: "unknown", message: `لا يوجد شيء لـ "${code}": باركود أو رقم تشغيلة غير معروف.`, order: clean(o) };
    const l = o.lines.find((x) => x.product.id === p.id);
    if (l) { l.qty_requested += 1; recompute(o); return { outcome: "quantity_increased", message: "", order: clean(o) }; }
    const n = line(o, p.id, 1, p.sale_price); n.planned_qty_hidden_or_0 = 0; if (o.state !== "draft") { n.origin = "added"; log(o, "add", n.product.name, "", "1", "", ctx.ext?.name); }
    recompute(o); return { outcome: "product_added", message: "", order: clean(o) };
  },
  lookup: (b) => {
    const q = (b.query ?? "").trim();
    const fold = (x) => x.replace(/[اأإآ]/g, "ا").replace(/[ىي]/g, "ي").replace(/[ةه]/g, "ه").toLowerCase();
    const has = (x) => fold(x ?? "").includes(fold(q));
    if (b.kind === "product") return products.filter((p) => !q || has(p.name) || has(p.name_en) || p.code.includes(q) || (q && p.barcode.includes(q)) || p.barcodes.some((x) => x.barcode === q)).map(({ name_en: _n, ...p }) => {
      const kind = b.role === "vendor" ? "purchase" : "sale", x = quoteOf(kind, b.partner_id, products.find((y) => y.id === p.id), p.uom_id, 1);
      return { ...p, available: free(b.warehouse_id, p.id), storable: true, ...(b.partner_id && b.role ? { [b.role === "vendor" ? "cost" : "sale_price"]: x.price_unit, discount: x.discount } : {}) }; });
    if (b.kind === "partner") return partners.filter((p) => !q || has(p.name) || p.ref.includes(q));
    if (b.kind === "lot") return q === "LOT-A1" ? [{ id: 1, name: "LOT-A1", product: P(3), expiration_date: null }] : [];
    return [];
  },
  alerts: (b) => {
    if (b.kind === "expiry") { const d = [{ id: 1, name: "LOT-A1", product: P(3), expiration_date: new Date(Date.now() + 5 * 864e5).toISOString(), alert_date: null, days_to_expiry: 5, expiry_state: "alert", qty: 120 }, { id: 2, name: "LOT-OLD", product: P(3), expiration_date: new Date(Date.now() - 2 * 864e5).toISOString(), alert_date: null, days_to_expiry: -2, expiry_state: "expired", qty: 12 }]; return { page: { total: d.length, offset: 0, limit: 200 }, data: d }; }
    const d = [{ id: 1, name: "P00012", partner: partners[1], state: "draft", receipt_status: "", is_late: false, date_planned: new Date().toISOString(), amount_total: 540, auto_source: "mto", currency: "EGP", supply_order: { id: 101, name: "SUP/2026/00101" } }];
    return { page: { total: 1, offset: 0, limit: 100 }, data: d };
  },
  reconcile_load: (b) => ({ invoices: [{ id: 1, role: "invoice", document: { id: 501, name: "INV/2026/0001" }, date: "2026-11-01", due: "2026-11-15", open_amount: 100, currency: "EGP", selected: false }, { id: 2, role: "invoice", document: { id: 502, name: "INV/2026/0002" }, date: "2026-11-02", due: "2026-11-20", open_amount: 200, currency: "EGP", selected: false }], payments: [{ id: 3, role: "payment", document: { id: 601, name: "BNK1/2026/0001" }, date: "2026-11-03", due: null, open_amount: 150, currency: "EGP", selected: true }] }),
  reconcile_run: (b) => { if (!b.invoice_ids?.length) throw new Err("nothing_to_do", "لا توجد أي من الفواتير المختارة مفتوحة في تلك الفترة.", "invoice_ids"); return { batch: "REC-20261104-1", pairs: [{ invoice: { id: 501, name: "INV/2026/0001" }, payment: { id: 601, name: "BNK1/2026/0001" }, amount: 100, invoice_left: 0 }, { invoice: { id: 502, name: "INV/2026/0002" }, payment: { id: 601, name: "BNK1/2026/0001" }, amount: 50, invoice_left: 150 }], remaining: 150 }; },
  rebate_accruals: () => { const d = [{ id: 1, name: "خصم الحجم — النور", program: "خصم الحجم الشهري", applies_to: "sale", partner: partners[0], date_from: "2026-10-01", date_to: "2026-10-31", turnover: 1000, reward_type: "percent", amount: 100, state: rebate.state, credit_note: null, free_goods_order: null }]; return { page: { total: 1, offset: 0, limit: 200 }, data: d }; },
  rebate_action: (b) => { const next = { confirm: "confirmed", settle: "settled", cancel: "cancel", reset_draft: "draft" }[b.action]; if (b.action === "settle" && rebate.state !== "confirmed") throw new Err("user_error", "كوّن مخصص الخصم قبل تسويته."); rebate.state = next; return { id: 1, state: next, amount: 100, credit_note: null }; },
};
const rebate = { state: "draft" };
const treasuries = [{ id: 21, name: "الخزينة الرئيسية", type: "cash", code: "CSH1", balance: 1000, currency: "EGP", has_account: true },
  { id: 22, name: "البنك الأهلي", type: "bank", code: "BNK1", balance: 5000, currency: "EGP", has_account: true }];
const cashMoves = [], expenses = [];
const odooExpense = { id: 900, name: "سحب من المرتب", state: "paid", amount: 250, date: "2026-11-01", product: { id: 33, name: "مرتب" }, journal: { id: 22, name: "البنك الأهلي" }, employee: { id: 5, name: "سامي السائق" }, source: "odoo", created_by: "محاسب أودو" };
const owners = [{ id: 57, name: "جاري الشريك الأول", code: "301001", partner: { id: 71, name: "الشريك الأول" }, moves: [] }, { id: 58, name: "جاري الشريك الثاني", code: "301002", partner: { id: 72, name: "الشريك الثاني" }, moves: [] }];
const ownerData = ({ moves, ...o }) => { const sum = (d) => moves.filter((m) => m.direction === d).reduce((s, m) => s + m.amount, 0); return { ...o, currency: "EGP", put_in: sum("inbound"), taken: sum("outbound"), balance: sum("inbound") - sum("outbound"), last_date: moves.at(-1)?.date ?? null }; };
const treasury = (id) => treasuries.find((j) => j.id === id) ?? (() => { throw new Err("not_found", "الخزينة غير موجودة.", "journal_id"); })();
const voucher = (kind, j, amount, extra = {}) => { const m = { id: cashMoves.length + 1, name: `MISC/2026/${String(cashMoves.length + 1).padStart(4, "0")}`, kind, date: "2026-11-05", ref: "", state: "posted", journal: { id: j.id, name: j.name }, partner: null, amount, direction: "inbound", counter_journal: null, ...extra }; cashMoves.unshift(m); return m; };
Object.assign(handlers, {
  partner_balances: (b) => { const d = b.kind === "vendor" ? [{ partner: partners[1], debit: 100, credit: 800, balance: 700, last_date: "2026-11-01" }] : [{ partner: partners[0], debit: 500, credit: 200, balance: 300, last_date: "2026-11-02" }]; return { page: { total: d.length, offset: 0, limit: 200, balance_total: d.reduce((a, r) => a + r.balance, 0) }, data: d }; },
  partner_statement: (b) => ({ partner: { ...partners.find((p) => p.id === b.partner_id), phone: "", ref: "" }, kind: b.kind, date_from: b.date_from ?? null, date_to: b.date_to ?? null, opening: 0, debit: 500, credit: 200, closing: 300, currency: "EGP", truncated: false,
    lines: [{ id: 1, date: "2026-10-10", due: null, document: { id: 1, name: "INV/2026/0001" }, journal: "فواتير العملاء", label: "فاتورة", debit: 500, credit: 0, balance: 500, open_amount: 300, reconciled: false },
      { id: 2, date: "2026-10-20", due: null, document: { id: 2, name: "MISC/2026/0001" }, journal: "الخزينة", label: "قبض", debit: 0, credit: 200, balance: 300, open_amount: 0, reconciled: true }] }),
  cash_journals: () => treasuries,
  cash_search: (b) => { const d = cashMoves.filter((m) => (!b.kind || m.kind === b.kind) && (!b.journal_id || m.journal.id === b.journal_id) && (!b.query || `${m.name} ${m.partner?.name ?? ""} ${m.ref}`.includes(b.query))); return listed(d, b, "date", "amount"); },
  cash_entry: (b) => { if (!(b.amount > 0)) throw new Err("validation_error", "المبلغ يجب أن يكون أكبر من صفر.", "amount"); const j = treasury(b.journal_id); const partner = partners.find((p) => p.id === b.partner_id); j.balance += b.direction === "in" ? b.amount : -b.amount; return voucher(b.direction === "in" ? "receipt" : "payment", j, b.amount, { partner, ref: b.ref ?? "", direction: b.direction === "in" ? "inbound" : "outbound" }); },
  cash_transfer: (b) => { const a = treasury(b.from_journal_id), c = treasury(b.to_journal_id); a.balance -= b.amount; c.balance += b.amount; return voucher("transfer", a, b.amount, { direction: "outbound", counter_journal: { id: c.id, name: c.name } }); },
  expense_products: () => [{ id: 31, name: "ضيافة", code: "EXP-1", cost: 0 }, { id: 32, name: "وقود", code: "EXP-2", cost: 0 }],
  expense_create: (b) => { const j = treasury(b.journal_id); j.balance -= b.amount; const e = { id: expenses.length + 1, name: b.product_id === 31 ? "ضيافة" : "وقود", state: "paid", amount: b.amount, date: b.date ?? "2026-11-05", product: { id: b.product_id, name: "ضيافة" }, journal: { id: j.id, name: j.name }, employee: null, source: "app", created_by: "المدير", move: { id: 900 + expenses.length, name: "EXP/0001" } }; expenses.unshift(e); return e; },
  expense_search: (b) => { const d = [...expenses, odooExpense].filter((e) => (!b.source || e.source === b.source) && (!b.query || `${e.name} ${e.employee?.name ?? ""}`.includes(b.query)) && (!b.journal_id || e.journal?.id === b.journal_id)); return { page: { total: d.length, offset: 0, limit: 100 }, data: d }; },
  owner_accounts: () => owners.map(ownerData),
  owner_statement: (b) => { const a = owners.find((o) => o.id === b.id); if (!a) throw new Err("not_found", "السجل لم يعد موجوداً.", "id"); let run = 0;
    return { account: ownerData(a), date_from: b.date_from ?? null, date_to: b.date_to ?? null, opening: 0, debit: ownerData(a).taken, credit: ownerData(a).put_in, closing: ownerData(a).balance, truncated: false,
      lines: a.moves.map((m) => ({ id: m.id, date: m.date, document: m.name, journal: m.journal.name, label: m.ref, debit: m.direction === "outbound" ? m.amount : 0, credit: m.direction === "inbound" ? m.amount : 0, balance: (run += m.direction === "inbound" ? m.amount : -m.amount), voucher_id: m.id })) }; },
  owner_transfer: (b) => { const a = owners.find((o) => o.id === b.account_id), j = treasury(b.journal_id), out = b.direction === "out"; if (out && b.amount > j.balance) throw new Err("validation_error", `رصيد ${j.name} هو ${j.balance} فقط.`, "amount");
    j.balance += out ? -b.amount : b.amount; const m = voucher("owner", j, b.amount, { partner: a.partner, ref: b.ref ?? "", direction: out ? "outbound" : "inbound", owner: a.id }); a.moves.push(m); return m; },
});

invoices.set(9001, { order: seed, doc: { id: 9001, name: "INV/2026/09001", kind: "invoice", state: "posted" }, lines: [{ id: 1, product: P(1), label: "شيبس حار", quantity: 30, uom: "وحدة", price_unit: 10, discount: 0, taxes: [], subtotal: 300, total: 300 }] });
// ---- phase 3: partners, stock, collecting an invoice, an order to start from
const limits = { 10: 1000, 11: 0 };
const status = (id, kind) => { const p = partners.find((x) => x.id === id); if (!p) throw new Err("not_found", "السجل لم يعد موجوداً.", "partner_id"); const late = id === 10 && kind !== "vendor";
  return { id, name: p.name, phone: p.phone, balance: late ? 800 : 0, overdue: late ? 300 : 0, overdue_days: late ? 12 : 0, oldest_due: late ? "2026-12-01" : null, credit_limit: limits[id] ?? 0, currency: "EGP" }; };
const full = (p, uomId) => ({ ...P(p.id), sale_price: p.sale_price, cost: p.cost, storable: true, uoms: p.uoms, uom_id: p.uom_id, _uom: uomId });
const stockRows = () => products.map((p) => { const w = warehouses.map((x) => ({ id: x.id, name: x.name, on_hand: STOCK[x.id]?.[p.id] ?? 0, free: STOCK[x.id]?.[p.id] ?? 0 })); if (p.id === 2) w[1] = { ...w[1], on_hand: -7, free: -7 };
  const on = w.reduce((s, x) => s + x.on_hand, 0); return { id: p.id, name: p.name, code: p.code, barcode: p.barcode, uom: p.uom, on_hand: on, free: on, minimum: 0, days_left: p.id === 3 ? 5 : p.id === 4 ? null : 60, last_out: p.id === 4 ? null : "2026-12-10T10:00:00Z", value: on * p.cost, warehouses: w }; });
const VIEW = { all: () => true, low: (r) => r.days_left !== null && r.days_left < 14, negative: (r) => r.warehouses.some((w) => w.on_hand < 0), slow: (r) => !r.last_out };
Object.assign(handlers, {
  partner_status: (b) => status(b.partner_id, b.kind),
  partner_search: (b) => { const d = partners.filter((p) => (b.kind === "vendor") === (p.id === 11) && (!b.query || `${p.name} ${p.ref} ${p.phone}`.includes(b.query))).map((p) => ({ ...status(p.id, b.kind), ref: p.ref })).filter((r) => !b.late || r.overdue_days); return { page: { total: d.length, offset: 0, limit: 25 }, data: d }; },
  partner_profile: (b) => ({ ...status(b.partner_id, b.kind), kind: b.kind, ref: "C-001", email: "", vat: "", address: "الإسكندرية", last_payment: { date: "2026-12-05", amount: 200 },
    items: [{ product: { id: 1, name: "شيبس حار" }, orders: 3, quantity: 120, uom: "وحدة", last_price: 9.5, last_discount: 0, last_uom: "وحدة", last_date: "2026-12-10T10:00:00Z" }],
    invoices: [...invoices.values()].map((i) => invoiceData(i, false)).slice(0, 8), supply_orders: [...orders.values()].filter((o) => o.partner.id === b.partner_id).map(summary).slice(0, 5), trade_orders: [] }),
  partner_update: (b) => { const p = partners.find((x) => x.id === b.partner_id); if ("phone" in b.values) p.phone = b.values.phone; if ("credit_limit" in b.values) limits[p.id] = b.values.credit_limit; return { id: p.id, phone: p.phone, credit_limit: limits[p.id] ?? 0 }; },
  order_template: (b) => { const all = b.source === "supply" ? [...orders.values()].filter((o) => o.order_type === b.kind) : [...trades.values()].filter((o) => o.kind === b.kind);
    const o = b.order_id ? all.find((x) => x.id === b.order_id) : all.filter((x) => x.partner.id === b.partner_id && x.state !== "cancel")[0]; if (!o) { if (b.order_id) throw new Err("not_found", "السجل لم يعد موجوداً."); return null; }
    return { order: { id: o.id, name: o.name, date: o.date_order }, partner: partners.find((p) => p.id === o.partner.id), warehouse_id: o.warehouse?.id ?? null, with_taxes: false, skipped: [],
      lines: o.lines.map((l) => ({ product: full(products.find((p) => p.id === l.product.id)), quantity: l.qty_requested ?? l.quantity, uom_id: l.uom_id })) }; },
  stock_search: (b) => { const base = stockRows().filter((r) => !b.query || `${r.name} ${r.code} ${r.barcode}`.includes(b.query)); const d = base.filter(VIEW[b.view ?? "all"]); if (b.sort === "high") d.sort((x, y) => y.on_hand - x.on_hand);
    return { page: { total: d.length, offset: 0, limit: 25, counts: Object.fromEntries(Object.entries(VIEW).map(([k, f]) => [k, base.filter(f).length])), value_total: d.reduce((s, r) => s + r.value, 0) }, data: d }; },
  invoice_pay: (b) => { const i = invoices.get(b.id); const left = invoiceData(i, false).amount_residual; if (b.amount > left) throw new Err("validation_error", "المبلغ أكبر من المتبقي.", "amount"); const j = treasury(b.journal_id); j.balance += b.amount; i.paid = (i.paid ?? 0) + b.amount;
    const inv = invoiceData(i, false); const m = voucher("receipt", j, b.amount, { partner: inv.partner, ref: b.ref ?? inv.name, direction: "inbound" }); m.of = b.id; return { ...m, invoice: inv }; },
  cash_read: (b) => { const m = cashMoves.find((x) => x.id === b.id); if (!m) throw new Err("not_found", "السجل لم يعد موجوداً."); const i = m.of && invoiceData(invoices.get(m.of), false);
    return { ...m, currency: "EGP", amount_text: "مائة جنيه", partner_kind: m.kind === "owner" ? "owner" : "customer", balance: m.kind === "owner" ? ownerData(owners.find((o) => o.id === m.owner)).balance : m.partner ? 700 : null, phone: "", company: { name: "Mock Co", phone: "0100", vat: "", address: "القاهرة" }, invoices: i ? [{ id: i.id, name: i.name, date: i.date, amount_total: i.amount_total, amount_residual: i.amount_residual }] : [] }; },
});

const advances = new Map();
const advLine = (l) => { const p = products.find((x) => x.id === l.product_id); const u = l.uom_id ? unitOf(p.id, l.uom_id) : { uom: p.uom, uom_id: p.uom_id };
  return { id: l.id ?? ++lineSeq, product: P(p.id), note: "", quantity: l.quantity, ...u, price_unit: l.price_unit ?? p.sale_price, discount: l.discount ?? 0, taxes: [] }; };
const advGet = (b) => { const d = advances.get(b.id); if (!d || d.kind !== b.kind) throw new Err("not_found", "السجل لم يعد موجوداً."); return d; };
function advData(d) {
  const lines = d.lines.map((l) => { const s = l.quantity * l.price_unit * (1 - l.discount / 100); return { ...l, subtotal: s, total: s }; });
  const total = lines.reduce((s, l) => s + l.total, 0), qty = lines.reduce((s, l) => s + l.quantity, 0);
  const paid = d.payments.filter((p) => p.state === "paid").reduce((s, p) => s + p.amount, 0);
  return { ...d, lines, line_count: lines.length, currency: "EGP", amount_untaxed: total, amount_total: total, has_discrepancy: false, promo_amount: 0,
    payment_state: paid >= total && paid > 0 ? "paid" : paid ? "partial" : "not_paid",
    report: d.state === "validated" ? { doc_qty: qty, order_qty: qty, doc_stock_qty: qty, move_qty: qty, done_qty: 0, invoiced_qty: qty, doc_amount: total, promo_amount: 0, order_amount: total, invoice_amount: total, paid_amount: paid } : null,
    allowed_actions: { draft: ["edit", "validate", "delete"], validated: ["cancel"], cancelled: ["draft"] }[d.state] };
}
Object.assign(handlers, {
  advance_options: (b) => ({ warehouses: warehouses.map(({ id, name, code }) => ({ id, name, code })), journals: treasuries.map(({ id, name, type }) => ({ id, name, type })),
    default_journal_id: null, picking_mode: "waiting", invoice_mode: "posted", stock_policy: b.kind === "delivery" ? "block" : null, promotions: b.kind === "delivery" }),
  advance_search: (b) => { const d = [...advances.values()].filter((x) => x.kind === b.kind && (!b.state || b.state.includes(x.state)) && !b.discrepancy).reverse().map(advData); return { page: { total: d.length, offset: 0, limit: 25 }, data: d }; },
  advance_read: (b) => advData(advGet(b)),
  advance_save: (b) => {
    const v = b.values, id = b.id ?? ++seq, old = b.id ? advGet(b) : null;
    if (old && old.state !== "draft") throw new Err("user_error", "لا يمكن تعديل غير المسودة.");
    const j = v.payment_journal_id ? treasury(v.payment_journal_id) : null, w = warehouses.find((x) => x.id === v.warehouse_id);
    const d = { id, kind: b.kind, name: old?.name ?? `${b.kind === "delivery" ? "PDL" : "PRC"}/2026/${String(id).padStart(5, "0")}`, state: "draft", partner: partners.find((p) => p.id === v.partner_id),
      date: v.date, warehouse: { id: w.id, name: w.name }, payment_mode: v.payment_mode, payment_journal: j && { id: j.id, name: j.name }, payment_amount: v.payment_amount ?? 0, note: v.note ?? "",
      with_taxes: !!b.with_taxes, apply_promotions: !!v.apply_promotions, coupon_codes: v.coupon_codes ?? "", order: null, pickings: [], invoices: [], payments: [], lines: b.lines.map(advLine) };
    advances.set(id, d); return advData(d);
  },
  advance_action: (b) => {
    const d = advGet(b), sale = d.kind === "delivery", total = advData(d).amount_total;
    if (b.action === "delete") { advances.delete(d.id); return { id: d.id, deleted: true }; }
    if (b.action === "validate") {
      if (sale && d.lines.some((l) => l.quantity > 500)) throw new Err("user_error", "الرصيد غير كافٍ في المخزن.");
      d.state = "validated"; d.order = { id: ++seq, name: `${sale ? "S" : "P"}${seq}`, state: b.approve === false ? "draft" : sale ? "sale" : "purchase" };
      d.pickings = [{ id: ++seq, name: `WH/${sale ? "OUT" : "IN"}/${seq}`, state: b.approve === false ? "done" : "assigned", kind: d.kind }];
      d.invoices = [{ id: ++seq, name: b.approve === false ? "" : `${sale ? "INV" : "BILL"}/2026/${seq}`, state: b.approve === false ? "draft" : "posted", move_type: sale ? "out_invoice" : "in_invoice", amount_total: total, payment_state: "not_paid" }];
      if (d.payment_mode === "immediate" && b.approve !== false) d.payments = [{ id: ++seq, name: `PCSH/${seq}`, state: "paid", amount: d.payment_amount || total, journal: d.payment_journal.name }];
    } else if (b.action === "cancel") { d.state = "cancelled"; d.order.state = "cancel"; for (const x of [...d.pickings, ...d.invoices]) x.state = "cancel"; for (const p of d.payments) p.state = "canceled"; }
    else d.state = "draft";
    return advData(d);
  },
});

// ---- phase 4: the salesman's van. `vans` starts empty; the user is told apart by who acts.
partners.push({ id: 12, name: "بقالة السلام", ref: "C-002", phone: "0100000003" });
const vans = [], visits = [], closings = [], extra = {}; // extra: partner → what the day added to the balance
const vanOf = (ctx) => vans.find((v) => v.active && v.ext_user?.id === ctx.ext?.id) ?? (() => { throw new Err("not_found", "لا توجد سيارة مخصصة لك بعد؛ اطلبها من المدير.", "van_id"); })();
const day = () => new Date().toISOString().slice(0, 10);
const vanDone = (b) => visits.find((v) => v.key === b.key);
const vanVisit = (van, b, result, more = {}) => { const p = partners.find((x) => x.id === b.partner_id); if (!p) throw new Err("not_found", "السجل لم يعد موجوداً.", "partner_id");
  const v = { id: ++seq, van: van.id, key: b.key, date: b.done_at, result, partner: { id: p.id, name: p.name }, note: b.note ?? "", sale: null, invoice: null, payment: null, amount_sale: 0, amount_paid: 0, notice: "", ...more }; visits.unshift(v); return v; };
const closeRow = (c) => ({ ...c, cash_difference: c.counted_cash - c.expected_cash });
const vanRow = (v) => { const mine = visits.filter((x) => x.van === v.id); return { ...v, cash: treasury(v.journal.id).balance, last_close: closings.find((c) => c.van.id === v.id && c.state === "accepted")?.date ?? null,
  today: { planned: v.route.length, visited: v.route.filter((s) => mine.some((x) => x.partner.id === s.partner.id)).length, customers: new Set(mine.map((x) => x.partner.id)).size, sales: mine.reduce((n, x) => n + x.amount_sale, 0), collected: mine.reduce((n, x) => n + x.amount_paid, 0), notices: 0 } }; };
Object.assign(handlers, {
  van_list: (_b, { ext }) => { if (!ext) throw new Err("access_denied", "مستخدم التطبيق غير موجود أو غير نشط."); return vans.map(vanRow); },
  van_save: (b) => { const x = b.values; let v = vans.find((y) => y.id === b.id); if (!v) { v = { id: ++seq }; vans.push(v); }
    if (x.journal_id) v.journal = { id: x.journal_id, name: treasury(x.journal_id).name }; else if (!v.journal) { const j = { id: ++seq, name: `نقدية ${x.name}`, type: "cash", code: "VAN", balance: 0, currency: "EGP", has_account: true }; treasuries.push(j); v.journal = { id: j.id, name: j.name }; }
    const u = [...users.values()].find((y) => y.id === x.ext_user_id);
    Object.assign(v, { name: x.name, active: x.active, warehouse: whRef(x.warehouse_id), ext_user: u ? { id: u.id, name: u.name } : null, route: x.route.map((s) => ({ partner: { id: s.partner_id, name: partners.find((p) => p.id === s.partner_id).name }, days: s.days })) }); return vanRow(v); },
  van_pack: (b, ctx) => { const v = vanOf(ctx), w = v.warehouse.id;
    return { van: { id: v.id, name: v.name, warehouse: v.warehouse }, made_at: new Date().toISOString(), day: day(), currency: "EGP",
      customers: partners.filter((p) => p.id !== 11).map((p) => { const s = status(p.id, "customer"); return { ...s, address: "", pricelist: p.id === 10 ? 5 : null, balance: s.balance + (extra[p.id] ?? 0) }; }),
      products: products.map((p) => ({ ...P(p.id), price: p.sale_price, on_hand: STOCK[w]?.[p.id] ?? 0, free: STOCK[w]?.[p.id] ?? 0 })), prices: { 5: { 4: 4.5 } },
      invoices: [...invoices.values()].map((i) => invoiceData(i, false)).filter((i) => i.kind === "invoice" && i.state === "posted" && i.amount_residual > 0).map((i) => ({ id: i.id, name: i.name, partner_id: i.partner.id, date: i.date, due: i.due, residual: i.amount_residual })),
      route: v.route.map((s) => ({ partner_id: s.partner.id, days: s.days })), today: visits.filter((x) => x.van === v.id), cash: treasury(v.journal.id).balance, closing: closings.filter((c) => c.state === "submitted" && c.van.id === v.id).map(closeRow)[0] ?? null }; },
  van_sale: (b, ctx) => { const v = vanOf(ctx), done = vanDone(b); if (done) return done; if (b.note === "refuse") throw new Err("user_error", "فترة المحاسبة مقفلة."); let total = 0;
    for (const l of b.lines) { const p = products.find((x) => x.id === l.product_id), r = p.uoms.find((u) => u.id === l.uom_id).ratio; (STOCK[v.warehouse.id] ??= {})[p.id] = (STOCK[v.warehouse.id][p.id] ?? 0) - l.quantity * r; total += l.quantity * (l.price_unit ?? p.sale_price * r) * (1 - (l.discount ?? 0) / 100); }
    treasury(v.journal.id).balance += b.paid; extra[b.partner_id] = (extra[b.partner_id] ?? 0) + total - b.paid; const n = ++seq;
    return vanVisit(v, b, "sale", { sale: { id: n, name: `S${n}` }, invoice: { id: 9001, name: `INV/2026/${n}` }, amount_sale: total, amount_paid: b.paid }); },
  van_collect: (b, ctx) => { const v = vanOf(ctx), done = vanDone(b); if (done) return done; treasury(v.journal.id).balance += b.amount; extra[b.partner_id] = (extra[b.partner_id] ?? 0) - b.amount; if (b.invoice_id) { const i = invoices.get(b.invoice_id); i.paid = (i.paid ?? 0) + b.amount; }
    return vanVisit(v, b, "collect", { payment: { id: ++seq, name: `PCSH/${seq}` }, amount_paid: b.amount }); },
  van_visit: (b, ctx) => vanDone(b) ?? vanVisit(vanOf(ctx), b, b.result),
  van_close_submit: (b, ctx) => { const v = vanOf(ctx), t = vanRow(v).today; if (closings.some((c) => c.state === "submitted" && c.van.id === v.id)) throw new Err("user_error", "يوجد تقفيل لهذه السيارة لم يُستلم بعد.");
    const lines = b.stock.map((s) => { const p = products.find((x) => x.id === s.product_id), e = STOCK[v.warehouse.id][p.id] ?? 0; return { product: { id: p.id, name: p.name }, uom: p.uom, expected: e, counted: s.counted, difference: s.counted - e }; });
    const c = { id: ++seq, van: { id: v.id, name: v.name }, state: "submitted", user: ctx.ext.name, date: new Date().toISOString(), expected_cash: treasury(v.journal.id).balance, counted_cash: b.counted_cash, note: b.note ?? "", sale_count: visits.filter((x) => x.sale).length, sale_total: t.sales, collected_total: t.collected, visit_count: t.customers, stock_differences: lines.filter((l) => l.difference).length, payment: null, accepted_by: "", lines };
    closings.unshift(c); return closeRow(c); },
  van_close_search: () => ({ page: { total: closings.length, offset: 0, limit: 30 }, data: closings.map(closeRow) }),
  van_close_accept: (b, ctx) => { const c = closings.find((x) => x.id === b.id), v = vans.find((x) => x.id === c.van.id); if (c.counted_cash > 0) { if (!b.to_journal_id) throw new Err("validation_error", "اختر أين تذهب النقدية.", "to_journal_id"); treasury(v.journal.id).balance -= c.counted_cash; treasury(b.to_journal_id).balance += c.counted_cash; } c.state = "accepted"; c.accepted_by = ctx.ext?.name ?? ""; return closeRow(c); },
  van_close_reject: (b) => { closings.splice(closings.findIndex((x) => x.id === b.id), 1); return { id: b.id }; },
});

// ---- sales and purchase returns. Two posted documents to return from: 9101 of partner 10, 9102 of vendor 11.
const returns = new Map(), RETURNS_FROM = {
  9101: { kind: "sale", name: "INV/2026/09101", partner: 10, warehouse: 1, lines: [{ id: 91011, p: 1, uom_id: 2, qty: 2, price: 120 }, { id: 91012, p: 4, uom_id: 3, qty: 10, price: 5 }, { id: 91013, p: 2, uom_id: 1, qty: 3, price: 10, gone: 3 }] },
  9102: { kind: "purchase", name: "BILL/2026/09102", partner: 11, warehouse: 1, lines: [{ id: 91021, p: 1, uom_id: 1, qty: 20, price: 6 }] },
};
const retRatio = (p, u) => products.find((x) => x.id === p).uoms.find((x) => x.id === u).ratio;
const retLeft = (src, l) => l.qty * retRatio(l.p, l.uom_id) - (l.gone ?? 0) - [...returns.values()].filter((d) => d.state === "validated" && d.invoice?.id === src).flatMap((d) => d.lines).filter((x) => x.invoice_line_id === l.id).reduce((n, x) => n + x.quantity * retRatio(l.p, x.uom_id), 0);
const retInvoice = (b) => { const id = b.invoice_id, i = RETURNS_FROM[id]; if (!i || i.kind !== b.kind) throw new Err("not_found", "السجل لم يعد موجوداً.", "invoice_id");
  return { id, name: i.name, date: "2026-11-29", currency: "EGP", partner: partners.find((p) => p.id === i.partner), warehouse: whRef(i.warehouse),
    lines: i.lines.map((l) => ({ invoice_line_id: l.id, product: P(l.p), quantity: l.qty, returnable: retLeft(id, l), ...unitOf(l.p, l.uom_id), price_unit: l.price, discount: 0, taxes: [] })) }; };
const retGet = (b) => { const d = returns.get(b.id); if (!d || d.kind !== b.kind) throw new Err("not_found", "السجل لم يعد موجوداً."); return d; };
const retData = (d) => { const lines = d.lines.map((l) => { const s = l.quantity * l.price_unit * (1 - l.discount / 100); return { ...l, subtotal: s, total: s }; }), total = lines.reduce((n, l) => n + l.total, 0);
  return { ...d, lines, line_count: lines.length, currency: "EGP", amount_untaxed: total, amount_tax: 0, amount_total: total, allowed_actions: { draft: ["edit", "validate", "delete"], validated: ["cancel"], cancelled: [] }[d.state] }; };
Object.assign(handlers, {
  return_options: () => ({ warehouses: warehouses.map(({ id, name, code }) => ({ id, name, code })) }),
  return_search: (b) => { const d = [...returns.values()].filter((x) => x.kind === b.kind && (!b.state || b.state.includes(x.state)) && (!b.query || `${x.name} ${x.reason}`.includes(b.query))).reverse().map(retData); return { page: { total: d.length, offset: 0, limit: 25 }, data: d }; },
  return_read: (b) => retData(retGet(b)),
  return_invoices: (b) => Object.entries(RETURNS_FROM).filter(([, i]) => i.kind === b.kind && i.partner === b.partner_id && (!b.query || i.name.includes(b.query) || i.lines.some((l) => P(l.p).name.includes(b.query))))
    .map(([id, i]) => ({ id: Number(id), name: i.name, ref: "", date: "2026-11-29", amount_total: i.lines.reduce((n, l) => n + l.qty * l.price, 0), currency: "EGP", items: i.lines.length })),
  return_invoice: retInvoice,
  return_save: (b, { ext }) => {
    const v = b.values, id = b.id ?? ++seq, old = b.id ? retGet(b) : null, src = v.invoice_id ? retInvoice({ kind: b.kind, invoice_id: v.invoice_id }) : null;
    if (old && old.state !== "draft") throw new Err("user_error", "التعديل للمسودة فقط.");
    const d = { id, kind: b.kind, state: "draft", name: old?.name ?? `${b.kind === "sale" ? "SR" : "PR"}/2026/${String(id).padStart(5, "0")}`, partner: src?.partner ?? partners.find((p) => p.id === v.partner_id), date: v.date, reason: v.reason,
      warehouse: whRef(v.warehouse_id), invoice: src && { id: src.id, name: src.name }, with_taxes: !!b.with_taxes, created_by: old?.created_by ?? ext?.name ?? "", pickings: [], credit_notes: [],
      lines: b.lines.map((l) => { const from = src?.lines.find((x) => x.invoice_line_id === l.invoice_line_id), p = products.find((x) => x.id === l.product_id), was = old?.lines.find((x) => x.id === l.id), u = unitOf(p.id, l.uom_id ?? p.uom_id), ratio = retRatio(p.id, u.uom_id);
        if (from && l.quantity * ratio > from.returnable + 1e-6) throw new Err("user_error", "أكثر من المتبقي على الفاتورة.");
        return { id: ++lineSeq, invoice_line_id: from?.invoice_line_id ?? null, product: P(p.id), quantity: l.quantity, qty_damaged: l.qty_damaged ?? 0, ...u, lot_name: l.lot_name ?? "", taxes: [], discount: l.discount ?? 0,
          price_unit: from ? from.price_unit / retRatio(p.id, from.uom_id) * ratio : l.price_unit ?? was?.price_unit ?? (b.kind === "sale" ? p.sale_price : p.cost) * ratio, invoiced: from?.quantity ?? null, returnable: from?.returnable ?? null }; }) };
    returns.set(id, d); return retData(d);
  },
  return_action: (b) => {
    const d = retGet(b), sale = d.kind === "sale";
    if (b.action === "delete") { returns.delete(d.id); return { id: d.id, deleted: true }; }
    if (b.action === "validate") {
      if (!sale && d.lines.some((l) => l.quantity * retRatio(l.product.id, l.uom_id) > 500)) throw new Err("user_error", "المتاح في المخزن الرئيسي هو 120 وحدة فقط.");
      for (const l of d.lines) l.qty_damaged = b.damaged?.[l.id] ?? l.qty_damaged;
      d.state = "validated"; d.pickings = [{ id: ++seq, name: `WH/${sale ? "IN" : "OUT"}/${seq}`, state: "done", kind: sale ? "receipt" : "delivery" }];
      d.credit_notes = [{ id: ++seq, name: b.approve === false ? "" : `${sale ? "RINV" : "RBILL"}/2026/${seq}`, state: b.approve === false ? "draft" : "posted", amount_total: retData(d).amount_total }];
    } else { d.state = "cancelled"; d.credit_notes[0].state = "cancel"; d.pickings.push({ id: ++seq, name: `WH/${sale ? "OUT" : "IN"}/${seq}`, state: "done", kind: sale ? "delivery" : "receipt" }); }
    return retData(d);
  },
  pending_documents: (b) => {
    const row = (d, kind, side, total, order, moves) => ({ id: d.id, kind, side, name: d.name, date: d.date, partner: d.partner, currency: "EGP", amount_total: total,
      order: order?.state === "draft" ? { id: order.id, name: order.name } : null, invoices: moves.filter((m) => m.state === "draft").map((m) => ({ id: m.id, name: m.name })), payment_missing: d.payment_mode === "immediate" && !d.payments.length });
    const rows = [...[...advances.values()].filter((d) => d.state === "validated").map((d) => row(d, d.kind, d.kind === "delivery" ? "sale" : "purchase", advData(d).amount_total, d.order, d.invoices)),
      ...[...returns.values()].filter((d) => d.state === "validated").map((d) => row(d, `${d.kind}_return`, d.kind, retData(d).amount_total, null, d.credit_notes))].filter((r) => r.order || r.invoices.length || r.payment_missing);
    const at = b.offset ?? 0, limit = b.limit ?? 50;
    return { page: { total: rows.length, offset: at, limit }, data: rows.slice(at, at + limit) };
  },
});

let mode = "up";
http.createServer(async (req, res) => {
  if (mode === "slow" && !req.url.startsWith("/__")) await new Promise((r) => setTimeout(r, 1700));
  const send = (status, body, type = "application/json") => { res.writeHead(status, { "Content-Type": type }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/__mode") { mode = url.searchParams.get("m") ?? "up"; return send(200, { mode }); } // test control: up | down | slow
  if (mode === "down") return req.destroy();
  if (url.pathname === "/web/webclient/version_info") return send(200, { jsonrpc: "2.0", id: null, result: { server_version: "20.0", server_version_info: [20, 0, 0, "final", 0, ""] } });
  const bearer = req.headers.authorization;
  if (bearer !== `Bearer ${KEY}` && bearer !== `Bearer ${KEY_NO_USER}`) return send(401, { name: "Unauthorized" });
  if (url.pathname === "/__calls") return send(200, calls);
  let m = url.pathname.match(/^\/supply_api\/print\/(\w+)\/(\w+)\/(\d+)$/);
  if (m) {
    const [, kind, fmt, id] = m;
    if (fmt === "pdf") { res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${kind}_${id}.pdf`); return send(200, Buffer.from(`%PDF-1.4 mock ${kind} #${id}`), "application/pdf"); }
    if (fmt === "xlsx") return send(200, Buffer.from("PK mock"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return send(200, `<!doctype html><html lang="ar" dir="rtl"><body><h1>${kind} #${id}</h1></body></html>`, "text/html; charset=utf-8");
  }
  m = url.pathname.match(/^\/json\/2\/supply\.api\/(\w+)$/);
  if (!m || req.method !== "POST") return send(404, { name: "NotFound" });
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : {};
    const method = m[1];
    const key = body.idempotency_key;
    calls.push({ method, body });
    const lang = body.context?.lang;
    if (lang && !LANGS.includes(lang)) return send(422, { name: "werkzeug.exceptions.UnprocessableEntity", message: `Invalid language code: ${lang}` });
    const h = handlers[method];
    if (!h) return send(404, { name: "NotFound" });
    if (key && seen.has(key)) return send(200, seen.get(key));
    const ext = body.context?.ext_user_id ? [...users.values()].find((u) => u.id === body.context.ext_user_id) : null;
    let out;
    try {
      const data = h(body, { ext, bearer });
      out = data && data.page ? { ok: true, data: data.data, ...data.page } : { ok: true, data };
      if (key) seen.set(key, out);
    } catch (e) {
      if (!(e instanceof Err)) { console.error(e); return send(500, { name: "Error", message: String(e) }); }
      out = { ok: false, error: { code: e.code, message: e.message, field: e.field ?? "" } };
    }
    send(200, out);
  });
}).listen(PORT, () => console.log(`mock odoo on :${PORT}`));

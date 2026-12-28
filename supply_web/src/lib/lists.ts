import "server-only";
import type { CurrentUser } from "./auth";
import { odooPage } from "./odoo";
import { seesAdvancePrices, type Permission } from "./permissions";
import { canSeePrices, redactAdvance, redactInvoice, redactOrder, redactReturn, redactStatus, redactStock, redactTrade } from "./prices";
import { attempt } from "./safe";
import { formatDate, TZ } from "./tz";
import type { T } from "./i18n/core";
import type { AdvanceSummary, CashMove, ExpenseRow, InvoiceSummary, OrderSummary, PartnerBalance, PartnerRow, PickingSummary, ReturnSummary, StockRow, StockView, TradeSummary } from "./types";
import { INVOICE_STATUS, MOVE_STATUS, TRADE, TRADE_STATE } from "@/components/trade/labels";
import { ADVANCE, ADVANCE_STATE, PAYMENT_STATE as ADVANCE_PAY } from "@/components/advance/labels";
import { RETURN, RETURN_STATE } from "@/components/returns/labels";
import { CASH_KIND, EXPENSE_SOURCE, EXPENSE_STATE, KIND, PICKING_STATE } from "@/components/labels";
import { INVOICE_KIND, INVOICE_STATE, PAYMENT_STATE } from "@/app/(app)/invoices/labels";

export const PAGE = 25;
export type SP = Record<string, string | undefined>;
export type Cell = string | number | null;
type Column<R> = [head: string, value: (row: R, t: T) => Cell];
type List<R> = {
  title: string; perm: Permission; method: string;
  /** the filters of the address turned into the arguments of the API */
  args: (sp: SP) => Record<string, unknown>;
  redact?: (row: R, user: CurrentUser) => R;
  /** which prices the amounts are, to sort by them only for who sees them */
  side?: (sp: SP) => "sale" | "purchase" | null;
  /** what it can be ordered by, when not by date and partner like the documents */
  sorts?: string[];
  columns: Column<R>[];
};

const date = (v: string | null | undefined): Cell => (v ? formatDate(v) : null);
const amount = <R extends { prices_hidden?: boolean }>(get: (r: R) => number) => (r: R): Cell => (r.prices_hidden ? null : get(r));
const define = <R>(l: List<R>) => l as unknown as List<unknown>;

const TRADE_STATES: Record<"sale" | "purchase", Record<string, string[]>> = {
  sale: { draft: ["draft", "sent"], sale: ["sale"], cancel: ["cancel"] },
  purchase: { draft: ["draft", "sent", "to approve"], purchase: ["purchase"], cancel: ["cancel"] },
};
const PICKING_STATES: Record<string, string[] | undefined> = { ready: ["assigned", "confirmed", "waiting"], done: ["done"], cancel: ["cancel"], all: undefined };
export const pickingState = (sp: SP) => (sp.state && sp.state in PICKING_STATES ? sp.state : "ready");

const trade = (kind: "sale" | "purchase") => define<TradeSummary>({
  title: TRADE[kind].title, perm: `${TRADE[kind].perm}.view` as Permission, method: "trade_search",
  args: (sp) => ({ kind, state: TRADE_STATES[kind][sp.state ?? ""], invoice_status: sp.invoice === "to_invoice" ? "to invoice" : undefined }),
  redact: (o, u) => redactTrade(o, u.permissions), side: () => kind,
  columns: [
    ["الرقم", (o) => o.name], [TRADE[kind].partner, (o) => o.partner.name], ["المرجع", (o) => o.partner_ref], ["التاريخ", (o) => date(o.date_order)],
    ["المخزن", (o) => o.warehouse?.name ?? null], ["الحالة", (o, t) => t(TRADE_STATE[o.state] ?? o.state)],
    [kind === "sale" ? "التسليم" : "الاستلام", (o, t) => t(MOVE_STATUS[o.move_status] ?? o.move_status)],
    ["الفوترة", (o, t) => t(INVOICE_STATUS[o.invoice_status] ?? o.invoice_status)],
    ["قبل الضريبة", amount((o) => o.amount_untaxed)], ["الضريبة", amount((o) => o.amount_tax)], ["الإجمالي", amount((o) => o.amount_total)], ["العملة", (o) => o.currency],
  ],
});
const advance = (kind: "delivery" | "receipt") => define<AdvanceSummary>({
  title: ADVANCE[kind].title, perm: `${ADVANCE[kind].perm}.view` as Permission, method: "advance_search",
  args: (sp) => ({ kind, ...(sp.state === "discrepancy" ? { discrepancy: true } : ["draft", "validated", "cancelled"].includes(sp.state ?? "") ? { state: [sp.state] } : {}) }),
  redact: (d, u) => redactAdvance(d, u.permissions),
  columns: [
    ["الرقم", (d) => d.name], [ADVANCE[kind].partner, (d) => d.partner.name], ["التاريخ", (d) => date(d.date)], ["المخزن", (d) => d.warehouse.name],
    ["الحالة", (d, t) => t(ADVANCE_STATE[d.state].label)], ["الدفع", (d, t) => (d.state === "validated" ? t(ADVANCE_PAY[d.payment_state].label) : null)],
    ["الإجمالي", amount((d) => d.amount_total)], ["العملة", (d) => d.currency],
  ],
});
const goodsReturn = (kind: "sale" | "purchase") => define<ReturnSummary>({
  title: RETURN[kind].title, perm: `${RETURN[kind].perm}.view` as Permission, method: "return_search",
  args: (sp) => ({ kind, state: ["draft", "validated", "cancelled"].includes(sp.state ?? "") ? [sp.state] : undefined }),
  redact: (d, u) => redactReturn(d, u.permissions), side: () => kind,
  columns: [
    ["الرقم", (d) => d.name], [RETURN[kind].partner, (d) => d.partner.name], ["التاريخ", (d) => date(d.date)], ["الفاتورة", (d) => d.invoice?.name ?? null], ["المخزن", (d) => d.warehouse.name],
    ["السبب", (d) => d.reason], ["الحالة", (d, t) => t(RETURN_STATE[d.state].label)], ["الأصناف", (d) => d.line_count], ["الإجمالي", amount((d) => d.amount_total)], ["العملة", (d) => d.currency], ["سجّله", (d) => d.created_by],
  ],
});

const VIEWS: StockView[] = ["all", "low", "negative", "slow"];
export const stockView = (sp: SP): StockView => VIEWS.find((v) => v === sp.view) ?? "all";

export const LISTS = {
  orders: define<OrderSummary>({
    title: "أوامر التوريد", perm: "orders.view", method: "order_search",
    args: (sp) => ({ state: sp.state ? [sp.state] : undefined, order_type: sp.type || undefined, invoice_state: sp.invoice || undefined }),
    redact: (o, u) => redactOrder(o, u.permissions),
    columns: [
      ["الأمر", (o) => o.name], ["رقم التوريد", (o) => o.supply_ref], ["الشريك", (o) => o.partner.name],
      ["النوع", (o, t) => t(o.order_type === "sale" ? "توريد لعميل" : "شراء من مورد")], ["التاريخ", (o) => date(o.date_order)], ["الأصناف", (o) => o.line_count],
      ["الحالة", (o, t) => t({ draft: "مسودة", confirmed: "مؤكد", closed: "مغلق", cancel: "ملغي" }[o.state])],
      ["التنفيذ", (o, t) => t({ none: "لم يبدأ", partial: "جزئي", done: "منفّذ" }[o.fulfillment_state])],
      ["الفوترة", (o, t) => t({ nothing: "لا شيء للفوترة", to_invoice: "جاهز للفوترة", invoiced: "مفوتر" }[o.invoice_state])],
      ["قبل الضريبة", amount((o) => o.amount_untaxed)], ["الضريبة", amount((o) => o.amount_tax)], ["الإجمالي", amount((o) => o.amount_total)], ["العملة", (o) => o.currency],
    ],
  }),
  sales: trade("sale"),
  purchases: trade("purchase"),
  "pre-deliveries": advance("delivery"),
  "pre-receipts": advance("receipt"),
  "sales-returns": goodsReturn("sale"),
  "purchase-returns": goodsReturn("purchase"),
  invoices: define<InvoiceSummary>({
    title: "الفواتير", perm: "invoices.view", method: "invoice_search",
    args: (sp) => ({ kind: sp.kind === "vendor" ? "vendor" : "customer", state: sp.state === "draft" ? ["draft"] : ["posted", "draft"],
      ...(sp.pay === "overdue" ? { overdue: true } : { payment_state: sp.pay || undefined }) }),
    redact: (i, u) => redactInvoice(i, u.permissions), side: (sp) => (sp.kind === "vendor" ? "purchase" : "sale"),
    columns: [
      ["الفاتورة", (i, t) => i.name || t("مسودة")], ["النوع", (i, t) => t(INVOICE_KIND[i.kind])], ["الشريك", (i) => i.partner.name], ["التاريخ", (i) => date(i.date)],
      ["الاستحقاق", (i) => date(i.due)], ["المصدر", (i) => i.origin], ["الحالة", (i, t) => t(INVOICE_STATE[i.state])],
      ["الدفع", (i, t) => (i.state === "posted" ? t(PAYMENT_STATE[i.payment_state] ?? i.payment_state) : null)],
      ["قبل الضريبة", amount((i) => i.amount_untaxed)], ["الضريبة", amount((i) => i.amount_tax)], ["الإجمالي", amount((i) => i.amount_total)],
      ["المتبقي", amount((i) => i.amount_residual)], ["العملة", (i) => i.currency],
    ],
  }),
  warehouse: define<PickingSummary>({
    title: "المخزن", perm: "warehouse.view", method: "picking_search",
    args: (sp) => ({ kind: sp.kind || undefined, state: PICKING_STATES[pickingState(sp)] }), side: () => null,
    columns: [
      ["الإذن", (p) => p.name], ["النوع", (p, t) => t(KIND[p.kind])], ["الشريك", (p) => p.partner?.name ?? null], ["من مخزن", (p) => p.from?.warehouse ?? null], ["إلى مخزن", (p) => p.to?.warehouse ?? null],
      ["أمر البيع / الشراء", (p) => p.sale_order?.name ?? p.purchase_order?.name ?? null], ["أمر التوريد", (p) => p.supply_order?.name ?? null], ["المصدر", (p) => p.origin], ["الأصناف", (p) => p.move_count], ["الموعد", (p) => date(p.scheduled_date)], ["تاريخ التنفيذ", (p) => date(p.date_done)],
      ["الحالة", (p, t) => t(PICKING_STATE[p.state][0])],
    ],
  }),
  cash: define<CashMove>({
    title: "الخزائن والنقدية", perm: "cash.view", method: "cash_search",
    args: (sp) => ({ kind: sp.kind || undefined, journal_id: Number(sp.journal) || undefined }),
    columns: [
      ["الرقم", (m) => m.name], ["النوع", (m, t) => t(CASH_KIND[m.kind])], ["التاريخ", (m) => date(m.date)], ["الخزينة", (m) => m.journal.name],
      ["الطرف", (m) => m.partner?.name ?? m.counter_journal?.name ?? null], ["المبلغ", (m) => (m.direction === "outbound" ? -m.amount : m.amount)], ["البيان", (m) => m.ref],
    ],
  }),
  expenses: define<ExpenseRow>({
    title: "المصروفات", perm: "expenses.create", method: "expense_search",
    args: (sp) => ({ source: sp.source === "app" || sp.source === "odoo" ? sp.source : undefined, journal_id: Number(sp.journal) || undefined }),
    columns: [["البند", (e) => e.product.name], ["البيان", (e) => e.name], ["الموظف", (e) => e.employee?.name ?? null], ["التاريخ", (e) => date(e.date)], ["الخزينة", (e) => e.journal?.name ?? null], ["المبلغ", (e) => e.amount],
      ["الحالة", (e, t) => t(EXPENSE_STATE[e.state] ?? e.state)], ["اتسجل من", (e, t) => t(EXPENSE_SOURCE[e.source])], ["سجّله", (e) => e.created_by]],
  }),
  balances: define<PartnerBalance>({
    title: "أرصدة العملاء والموردين", perm: "accounting.ledger", method: "partner_balances",
    args: (sp) => ({ kind: sp.kind === "vendor" ? "vendor" : "customer", include_zero: sp.zero === "1" }),
    columns: [["الاسم", (r) => r.partner.name], ["مدين", (r) => r.debit], ["دائن", (r) => r.credit], ["الرصيد", (r) => r.balance], ["آخر حركة", (r) => date(r.last_date)]],
  }),
  partners: define<PartnerRow>({
    title: "العملاء والموردون", perm: "partners.view", method: "partner_search",
    args: (sp) => ({ kind: sp.kind === "vendor" ? "vendor" : "customer", late: sp.late === "1" }),
    redact: (r, u) => redactStatus(r, u.permissions), sorts: [],
    columns: [
      ["الاسم", (r) => r.name], ["الكود", (r) => r.ref], ["الهاتف", (r) => r.phone], ["الرصيد", (r) => (r.hidden ? null : r.balance)],
      ["متأخر السداد", (r) => (r.hidden ? null : r.overdue)], ["أيام التأخير", (r) => r.overdue_days || null], ["حد الائتمان", (r) => (r.hidden ? null : r.credit_limit || null)],
    ],
  }),
  stock: define<StockRow>({
    title: "أرصدة المخزون", perm: "warehouse.view", method: "stock_search",
    args: (sp) => ({ view: stockView(sp), warehouse_id: Number(sp.warehouse) || undefined }),
    redact: (r, u) => redactStock(r, u.permissions), side: () => "purchase", sorts: ["high", "low", "value"],
    columns: [
      ["الصنف", (r) => r.name], ["الكود", (r) => r.code], ["الباركود", (r) => r.barcode], ["الوحدة", (r) => r.uom], ["الرصيد", (r) => r.on_hand], ["المتاح", (r) => r.free],
      ["حسب المخزن", (r) => r.warehouses.map((w) => `${w.name}: ${w.on_hand}`).join(" | ")], ["يكفي (يوم)", (r) => r.days_left], ["آخر صرف", (r) => date(r.last_out)], ["القيمة بالتكلفة", (r) => r.value || null],
    ],
  }),
};
export type ListName = keyof typeof LISTS;
export const isList = (name: string): name is ListName => Object.hasOwn(LISTS, name);

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const SORTS = ["new", "old", "high", "low", "partner"];
export const seesAmounts = (name: ListName, user: CurrentUser, sp: SP) => {
  const l = LISTS[name];
  if (name === "orders") return user.permissions.has("prices.sale") && user.permissions.has("prices.cost");
  if (name === "pre-deliveries" || name === "pre-receipts") return seesAdvancePrices(user.permissions, name === "pre-deliveries" ? "delivery" : "receipt");
  const side = l.side?.(sp);
  return side === null ? false : side === undefined || canSeePrices(user.permissions, side);
};

/** One page of a list, as its address asks for it: the screen and the Excel file read the same rows. */
export async function loadList<R>(name: ListName, user: CurrentUser, sp: SP, offset: number, limit: number) {
  const list = LISTS[name] as unknown as List<R>;
  const money = list.sorts ? ["value"] : ["high", "low"];
  const sort = sp.sort && (list.sorts ?? SORTS).includes(sp.sort) && (seesAmounts(name, user, sp) || !money.includes(sp.sort)) ? sp.sort : undefined;
  const args = {
    ...list.args(sp), offset, limit,
    query: sp.q?.trim() || undefined,
    ...(name === "balances" || name === "partners" ? {} : name === "stock" ? { sort } : { date_from: sp.from && ISO.test(sp.from) ? sp.from : undefined, date_to: sp.to && ISO.test(sp.to) ? sp.to : undefined, sort }),
  };
  const page = await odooPage<R>(list.method, args, { extUserId: user.odooExtId, tz: TZ });
  return { ...page, data: list.redact ? page.data.map((r) => list.redact!(r, user)) : page.data };
}

export async function listPage<R>(name: ListName, user: CurrentUser, sp: SP) {
  const page = Math.max(1, Math.trunc(Number(sp.page)) || 1);
  const loaded = await attempt(() => loadList<R>(name, user, sp, (page - 1) * PAGE, PAGE));
  return loaded.ok ? { ...loaded, page, pages: Math.max(1, Math.ceil(loaded.data.total / PAGE)) } : loaded;
}

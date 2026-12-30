export type Partner = { id: number; name: string };
export type Uom = { id: number; name: string; ratio: number };
export type Product = {
  id: number; name: string; barcode: string; code?: string; tracking: "lot" | "serial" | "none"; uom: string;
  uom_id?: number; uoms?: Uom[];
  /** barcodes of its packagings (carton, box…) and the unit each one stands for */
  barcodes?: { barcode: string; uom_id: number; uom: string; ratio: number }[];
  /** false: a service or an item whose stock is not followed */
  storable?: boolean;
};
export type WarehouseRef = { id: number; name: string };

export type SupplyLine = {
  id: number;
  line_no: number;
  product: Product;
  requested_product: Product | null;
  substitution_reason: string;
  origin: "requested" | "added";
  note: string;
  qty_initial: number;
  qty_requested: number;
  qty_change: number;
  qty_done: number;
  qty_invoiced: number;
  qty_unplanned: number;
  uom: string;
  uom_id: number;
  price_unit: number;
  discount: number;
  taxes: string[];
  invoice_group: string;
  lot: { id: number; name: string; expiration_date: string | null } | null;
  lot_name: string;
  subtotal: number;
};

export type LinkedDocument = {
  model: "sale.order" | "purchase.order" | "stock.picking" | "account.move";
  id: number;
  name: string;
  state: string;
  kind: string;
};

export type ChangeLogEntry = {
  date: string;
  type: "add" | "remove" | "substitute" | "qty" | "price" | "reopen";
  item: string;
  old: string;
  new: string;
  reason: string;
  user: string;
  app_user: string;
};

export type OrderState = "draft" | "confirmed" | "closed" | "cancel";

export type OrderSummary = {
  id: number;
  name: string;
  supply_ref: string;
  order_type: "sale" | "purchase";
  state: OrderState;
  fulfillment_state: "none" | "partial" | "done";
  invoice_state: "nothing" | "to_invoice" | "invoiced";
  partner: Partner;
  currency: string;
  date_order: string;
  amount_untaxed: number;
  amount_tax: number;
  amount_total: number;
  note: string;
  line_count: number;
  linked_supply_id: number | null;
  warehouse: WarehouseRef | null;
  with_taxes: boolean;
  /** set by the web server when the user may not see this order's prices (they are zeroed) */
  prices_hidden?: boolean;
};

export type SupplyOrder = OrderSummary & {
  lines: SupplyLine[];
  documents: LinkedDocument[];
  change_log: ChangeLogEntry[];
  allowed_actions: string[];
  grouping_warning: string;
  uninvoiced_lines?: number;
  uninvoiced_amount?: number;
  created?: { model: string; id: number; name: string };
};

export type ScanResult = {
  outcome:
    | "product_added"
    | "quantity_increased"
    | "lot_attached"
    | "lot_added"
    | "new_lot_name"
    | "unknown"
    | "ambiguous"
    | "rejected";
  message: string;
  order: SupplyOrder;
};

export type ExpiryAlert = {
  id: number;
  name: string;
  product: Product;
  expiration_date: string;
  alert_date: string | null;
  days_to_expiry: number;
  expiry_state: "ok" | "alert" | "expired";
  qty: number;
};

export type AutoPurchase = {
  id: number;
  name: string;
  partner: Partner;
  state: string;
  receipt_status: string;
  is_late: boolean;
  date_planned: string | null;
  amount_total: number;
  auto_source: string;
  currency: string;
  supply_order: { id: number; name: string } | null;
};

export type OpenItem = {
  id: number;
  role: "invoice" | "payment";
  document: { id: number; name: string };
  date: string;
  due: string | null;
  open_amount: number;
  currency: string;
  selected: boolean;
};

export type RebateAccrual = {
  id: number;
  name: string;
  program: string;
  applies_to: "sale" | "purchase";
  partner: Partner;
  date_from: string;
  date_to: string;
  turnover: number;
  reward_type: string;
  amount: number;
  state: "draft" | "confirmed" | "settled" | "cancel";
  credit_note: { id: number; name: string } | null;
  free_goods_order: { id: number; name: string } | null;
};

export type LookupProduct = Product & { code: string; sale_price: number; cost: number; discount?: number; available?: number | null };
export type PriceQuote = { product_id: number; uom_id: number; price_unit: number | null; discount: number | null; available: number | null };
export type LookupPartner = { id: number; name: string; ref: string; phone: string };

export type PickingKind = "delivery" | "receipt" | "internal";
export type PickingState = "draft" | "waiting" | "confirmed" | "assigned" | "done" | "cancel";

export type MoveEntry = {
  id: number;
  quantity: number;
  lot_name: string;
  lot: { id: number; name: string; expiration_date: string | null } | null;
};

export type PickingMove = {
  id: number;
  line_no: number;
  note: string;
  state: string;
  product: Product;
  uom: string;
  uom_id: number;
  /** how many of the item's own unit one counted unit is */
  uom_ratio: number;
  /** the unit the order was written in, when it is not the one counted */
  pack: { name: string; ratio: number } | null;
  demand: number;
  quantity: number;
  picked: boolean;
  entries: MoveEntry[];
  auto_lot: boolean;
  supply_line_id: number | null;
};

export type PickingSummary = {
  id: number;
  name: string;
  state: PickingState;
  kind: PickingKind;
  partner: Partner | null;
  origin: string;
  scheduled_date: string | null;
  date_done: string | null;
  sale_order?: { id: number; name: string } | null;
  purchase_order?: { id: number; name: string } | null;
  supply_order: { id: number; name: string; supply_ref: string } | null;
  backorder_of: { id: number; name: string } | null;
  move_count: number;
  from?: { id: number; name: string; warehouse: string };
  to?: { id: number; name: string; warehouse: string };
  note?: string;
};

export type Picking = PickingSummary & {
  moves: PickingMove[];
  backorders: { id: number; name: string; state: string }[];
  can_edit: boolean;
  can_validate: boolean;
  can_cancel: boolean;
  can_return: boolean;
  created_backorders?: { id: number; name: string }[];
  return_picking?: { id: number; name: string };
};

export type PickingScan = {
  outcome: "quantity_increased" | "lot_entry" | "new_lot_name" | "need_lot" | "unknown" | "ambiguous" | "rejected";
  message: string;
  picking: Picking;
};

// ---- dashboard (supply.api `dashboard`)
export type DashSeriesPoint = { date: string; sale: number; purchase: number; count: number };
export type DashboardData = {
  period: { days: number; start: string; end: string; granularity: "day" | "week" | "month" };
  currency: string;
  sections: string[];
  orders?: {
    kpis: {
      orders: { value: number; previous: number };
      value: { value: number; previous: number | null; sale: number; purchase: number };
      fill_rate: { value: number | null; previous: number | null };
      changed_share: { value: number | null };
      to_confirm: number;
      to_invoice: number;
    };
    series: DashSeriesPoint[];
    status: Record<"draft" | "confirmed" | "closed" | "cancel", number>;
    funnel: { key: "confirmed" | "moving" | "delivered" | "invoiced"; count: number }[];
    top_items: Record<"sale" | "purchase", { product: Partner; requested: number; done: number }[]>;
    top_partners: Record<"sale" | "purchase", { partner: Partner; amount: number; orders: number }[]>;
    changes: { by_type: Record<string, number>; total: number };
  };
  warehouse?: {
    series: { date: string; delivery: number; receipt: number }[];
    heat: number[][];
    totals: { delivery: number; receipt: number; units: { delivery: number; receipt: number } };
    ready: { delivery: number; receipt: number };
  };
  expiry?: { buckets: { key: "expired" | "d7" | "d30" | "d60"; lots: number; qty: number }[] };
  rebates?: { by_state: Record<"draft" | "confirmed" | "settled", number>; open_by_kind: Record<"sale" | "purchase", number> };
  sales?: DashTrade;
  purchases?: DashTrade;
  customer_invoices?: DashInvoices;
  vendor_invoices?: DashInvoices;
  predelivery?: DashAdvance;
  prereceipt?: DashAdvance;
  salesreturn?: { drafts: number };
  purchasereturn?: { drafts: number };
  /** prices this user may not see (their amounts are zero above) */
  hidden?: Record<"sale" | "purchase" | "predelivery" | "prereceipt", boolean>;
};
export type DashTrade = { orders: { value: number; previous: number }; value: { value: number; previous: number }; to_confirm: number; to_invoice: number };
export type DashInvoices = { overdue: number; overdue_amount: number; drafts: number };
export type DashAdvance = { drafts: number; validated: number; amount: number };

export type CashJournal = { id: number; name: string; type: "cash" | "bank"; code: string; balance: number; currency: string; has_account: boolean };
export type CashMove = {
  id: number; name: string; kind: "receipt" | "payment" | "transfer" | "owner" | "expense"; date: string; ref: string; state: string;
  journal: { id: number; name: string }; partner: { id: number; name: string } | null; amount: number; direction: "inbound" | "outbound"; counter_journal: { id: number; name: string } | null;
};
export type ExpenseRow = {
  id: number; name: string; state: string; amount: number; date: string | null;
  product: { id: number; name: string };
  /** null: an employee paid it, no treasury has moved */
  journal: { id: number; name: string } | null; employee: { id: number; name: string } | null; source: "app" | "odoo"; created_by: string;
};
/** The current account of an owner of the company; a positive balance is what the company owes them. */
export type OwnerAccount = {
  id: number; name: string; code: string; partner: { id: number; name: string }; currency: string;
  put_in: number; taken: number; balance: number; last_date: string | null;
};
export type OwnerStatement = {
  account: OwnerAccount; date_from: string | null; date_to: string | null; opening: number; debit: number; credit: number; closing: number; truncated: boolean;
  lines: { id: number; date: string; document: string; journal: string; label: string; debit: number; credit: number; balance: number; voucher_id: number | null }[];
};
export type ExpenseProduct = { id: number; name: string; code: string; cost: number };

export type PartnerBalance = { partner: { id: number; name: string }; debit: number; credit: number; balance: number; last_date: string | null };
export type StatementLine = {
  id: number; date: string; due: string | null; document: { id: number; name: string }; journal: string; label: string;
  debit: number; credit: number; balance: number; open_amount: number; reconciled: boolean;
};
export type Statement = {
  partner: { id: number; name: string; phone: string; ref: string }; kind: "customer" | "vendor";
  date_from: string | null; date_to: string | null; opening: number; debit: number; credit: number; closing: number;
  currency: string; lines: StatementLine[]; truncated: boolean;
};

export type HistoryRow = {
  order: { id: number; name: string }; partner: Partner; date: string | null; price_unit: number; discount: number;
  quantity: number; uom: string; currency: string; same_partner: boolean;
};
export type ProductInsight = {
  product: Product; cost: number | null; sale_price: number | null; currency: string; on_hand: number; forecast: number;
  vendor_prices: { partner: Partner; price: number; min_qty: number; currency: string; delay: number; date_start: string | null; date_end: string | null }[];
  purchase_history: HistoryRow[]; sale_history: HistoryRow[];
  hidden: { cost: boolean; sale: boolean };
};
export type Warehouse = { id: number; name: string; code: string; location: { id: number; name: string } };
export type InvoiceKind = "invoice" | "credit_note" | "vendor_bill" | "vendor_credit_note";
export type InvoiceSummary = {
  id: number; name: string; kind: InvoiceKind; state: "draft" | "posted" | "cancel"; payment_state: string;
  partner: Partner; date: string | null; due: string | null; ref: string; origin: string; currency: string;
  amount_untaxed: number; amount_tax: number; amount_total: number; amount_residual: number;
  supply_order: { id: number; name: string } | null; prices_hidden?: boolean;
};
export type Invoice = InvoiceSummary & {
  lines: { id: number; product: Product | null; label: string; quantity: number; uom: string; price_unit: number; discount: number; taxes: string[]; subtotal: number; total: number }[];
  narration: string; partner_phone?: string;
};
export type WorkflowSettings = { auto_delivery: boolean; auto_receipt: boolean; auto_invoice: boolean; auto_post_invoice: boolean };

export type TradeKind = "sale" | "purchase";
export type TradeLine = {
  id: number; product: Product; note: string; quantity: number; uom: string; uom_id: number; qty_moved: number; qty_invoiced: number;
  lot: { id: number; name: string; expiration_date: string | null } | null; lot_name: string;
  price_unit: number; discount: number; taxes: string[]; subtotal: number; total: number;
};
export type TradeSummary = {
  id: number; name: string; kind: TradeKind; state: string; partner: Partner; date_order: string; currency: string; partner_ref: string;
  note: string; amount_untaxed: number; amount_tax: number; amount_total: number; invoice_status: string; move_status: string;
  warehouse: WarehouseRef | null;
  with_taxes: boolean; locked: boolean; supply_order: { id: number; name: string } | null; line_count: number; prices_hidden?: boolean;
};
export type TradeOrder = TradeSummary & {
  lines: TradeLine[];
  pickings: { id: number; name: string; state: string; kind: "delivery" | "receipt" | "internal" }[];
  invoices: { id: number; name: string; state: string; move_type: string; amount_total: number; payment_state: string }[];
  allowed_actions: string[];
  created?: { model: string; id: number; name: string };
  notice?: string;
};
export type TradeScan = { outcome: ScanResult["outcome"]; message: string; order: TradeOrder };
export type LookupLot = { id: number; name: string; product: Product; expiration_date: string | null };

export type AdvanceKind = "delivery" | "receipt";
export type AdvanceState = "draft" | "validated" | "cancelled";
export type AdvanceLine = {
  id: number; product: Product; note: string; quantity: number; uom: string; uom_id: number;
  price_unit: number; discount: number; taxes: string[]; subtotal: number; total: number;
};
export type AdvanceSummary = {
  id: number; name: string; kind: AdvanceKind; state: AdvanceState; partner: Partner; date: string; currency: string;
  warehouse: { id: number; name: string }; payment_mode: "deferred" | "immediate"; payment_state: "not_paid" | "partial" | "paid";
  amount_untaxed: number; amount_total: number; line_count: number; has_discrepancy: boolean; prices_hidden?: boolean;
};
export type AdvanceReport = Record<
  "doc_qty" | "order_qty" | "doc_stock_qty" | "move_qty" | "done_qty" | "invoiced_qty"
  | "doc_amount" | "promo_amount" | "order_amount" | "invoice_amount" | "paid_amount", number>;
export type AdvanceDoc = AdvanceSummary & {
  note: string; with_taxes: boolean; payment_journal: { id: number; name: string } | null; payment_amount: number;
  apply_promotions: boolean; coupon_codes: string; promo_amount: number;
  order: { id: number; name: string; state: string } | null;
  lines: AdvanceLine[];
  pickings: TradeOrder["pickings"]; invoices: TradeOrder["invoices"];
  payments: { id: number; name: string; state: string; amount: number; journal: string }[];
  report: AdvanceReport | null; allowed_actions: string[];
};
export type AdvanceOptions = {
  warehouses: { id: number; name: string; code: string }[]; journals: { id: number; name: string; type: string }[];
  default_journal_id: number | null; picking_mode: "draft" | "waiting" | "done"; invoice_mode: "draft" | "posted";
  stock_policy: "block" | "allow" | null; promotions: boolean;
};

/** Where a partner's account stands; amounts are 0 with `hidden` for who may not see the ledger. */
export type PartnerStatus = {
  id: number; name: string; phone: string; balance: number; overdue: number; overdue_days: number; oldest_due: string | null; credit_limit: number;
  currency?: string; hidden?: boolean; over_limit?: boolean;
};
export type PartnerRow = PartnerStatus & { ref: string };
export type PartnerItem = {
  product: { id: number; name: string }; orders: number; quantity: number; uom: string; last_price: number; last_discount: number; last_uom: string; last_date: string | null;
};
export type PartnerProfile = PartnerRow & {
  kind: "customer" | "vendor"; email: string; vat: string; address: string; currency: string; last_payment: { date: string; amount: number } | null;
  items: PartnerItem[]; invoices: InvoiceSummary[]; supply_orders: OrderSummary[]; trade_orders: TradeSummary[]; prices_hidden?: boolean;
};
export type OrderTemplate = {
  order: { id: number; name: string; date: string | null }; partner: LookupPartner; warehouse_id: number | null; with_taxes: boolean;
  lines: { product: LookupProduct; quantity: number; uom_id: number }[]; skipped: string[];
};
export type StockView = "all" | "low" | "negative" | "slow";
export type StockRow = {
  id: number; name: string; code: string; barcode: string; uom: string; on_hand: number; free: number; minimum: number; days_left: number | null; last_out: string | null; value: number;
  warehouses: { id: number; name: string; on_hand: number; free: number }[];
};
export type CashReceipt = CashMove & {
  currency: string; amount_text: string; partner_kind: "customer" | "vendor" | "owner"; balance: number | null; phone: string;
  company: { name: string; phone: string; vat: string; address: string };
  invoices: { id: number; name: string; date: string | null; amount_total: number; amount_residual: number }[];
};

/** Goods a customer gives back (`sale`), or that go back to a vendor (`purchase`). */
export type ReturnKind = "sale" | "purchase";
export type ReturnState = "draft" | "validated" | "cancelled";
export type ReturnLine = {
  id: number; invoice_line_id: number | null; product: Product; quantity: number; qty_damaged: number; uom: string; uom_id: number;
  price_unit: number; discount: number; taxes: string[]; lot_name: string; subtotal: number; total: number; invoiced: number | null;
  /** what can still be returned from its invoice, in the item's own unit (a draft only) */
  returnable: number | null;
};
export type ReturnSummary = {
  id: number; name: string; kind: ReturnKind; state: ReturnState; partner: Partner; date: string; currency: string; reason: string; warehouse: WarehouseRef;
  invoice: { id: number; name: string } | null; amount_discount: number; amount_untaxed: number; amount_tax: number; amount_total: number; line_count: number; created_by: string; prices_hidden?: boolean;
};
export type ReturnDoc = ReturnSummary & {
  with_taxes: boolean; lines: ReturnLine[]; pickings: TradeOrder["pickings"];
  credit_notes: { id: number; name: string; state: string; amount_total: number }[]; allowed_actions: string[];
};
export type ReturnInvoiceRef = { id: number; name: string; ref: string; date: string; amount_total: number; currency: string; items: number };
/** An invoice as the start of a return: its goods and what is left of each (`returnable`, in the item's own unit). */
export type ReturnSource = {
  discount_rate: number; // of the discounts written as lines of their own on the invoice
  id: number; name: string; date: string; currency: string; partner: Partner; warehouse: WarehouseRef | null; prices_hidden?: boolean;
  lines: { invoice_line_id: number; product: Product; quantity: number; returnable: number; uom: string; uom_id: number; price_unit: number; discount: number; taxes: string[] }[];
};

/** Goods already moved whose papers in Odoo still wait for someone who may approve them. */
export type PendingDocument = {
  id: number; kind: "delivery" | "receipt" | "sale_return" | "purchase_return"; side: "sale" | "purchase"; name: string; date: string;
  partner: { id: number; name: string }; order: { id: number; name: string } | null; invoices: { id: number; name: string }[];
  payment_missing: boolean; amount_total: number; currency: string; prices_hidden?: boolean;
};

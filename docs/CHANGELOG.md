# Changes

The version before each release is kept as a git tag (`v3.0-before-audit-fixes`, then `v4.x`).

## v5.1 — receive and deliver without approving; an item asked for twice stays two lines

- New app permission `documents.approve` (every existing role is given it once, so nothing changes until it is taken
  away). Without it, validating a pre-delivery, a pre-receipt or a return moves the goods at once, and the order, the
  invoice and the credit note stay drafts in Odoo; an immediate payment is not recorded. Goods that need a lot number
  are left to the warehouse.
- *Waiting for approval* (`/pending`): goods moved whose papers are still drafts, or whose payment is missing.
- Transfers of a supply order no longer merge an item asked for twice: transfer, printed transfer, scanning, invoice
  and back order keep one line for each, with its number.
- Upgrade `document_enhancement` and `supply_order` (the others follow), then the app.

## v5.0.2 — quantity and unit in two columns on the invoice

Odoo's own invoice (printed from the app or from Odoo, customer and vendor) has a *Unit* column of its own, like the
Commercial Bill. Upgrade `invoice_customization`.

## v5.0.1 — the preview shows the printed page

*Preview* in the app showed Odoo's page without its styles, fonts and logo, which are on Odoo's address only. It now opens
the PDF itself inside the browser, for every document. App only.

## v5.0 — sales returns and purchase returns

New module `supply_return` and two app pages, **Sales Returns** and **Purchase Returns**, for goods given back outside a
supply order (returns made inside an order stay where they are).

- Goods come **from an earlier invoice** (its items and prices, never more than what is left to return) or **without an
  invoice** (searched or scanned, with a typed price, for old goods).
- A draft moves nothing. **Validating** moves the stock and posts the credit note together, or does neither. A vendor
  return never takes more than the warehouse has.
- A discount written as a line of its own on the invoice is shared out: goods are credited less their share of it.
- What a customer gives back can be marked **damaged**: it is credited but does not go back to the goods for sale.
- The credit note only lowers the partner's balance; money given back is recorded from the treasuries page.
- **Cancelling** a validated return (managers) reverses the stock and the credit note.
- The return note prints with or without prices.

New permissions `salesreturn.*` and `purchasereturn.*` (`view`, `edit`, `validate`, `cancel`), given once: managers all,
accountant view, edit and validate, storekeeper view and edit. Prices stay hidden from whoever may not see them.

Upgrade `supply_api`, then install `supply_return` (needs `supply_advance`).

| Method | What it does |
|---|---|
| `return_options`, `return_search`, `return_read` | warehouses; the list; one return |
| `return_invoices`, `return_invoice` | a partner's invoices; one invoice with what is left to return, in the item's own unit |
| `return_save` | creates or changes a draft |
| `return_action` | `validate` (with `damaged: {line id: quantity}`), `cancel`, `delete` (a draft) |
| `dashboard` | sections `salesreturn`, `purchasereturn` |

## v4.9.2 — quantity and unit in two columns on the Commercial Bill

The printed bill now has a *Unit* column of its own, as its XLSX already had. Upgrade `invoice_customization`.

## v4.9.1 — the Commercial Bill is numbered without gaps

Items of one Invoice Group print as one line, and items not moved do not print; the numbers of the supply order then
jumped (20, 23). The Commercial Bill (print and XLSX) now numbers its own lines 1, 2, 3…; the order keeps its numbers.
No database upgrade, a restart is enough.

## v4.9 — a closed order can be reopened, closing warns about goods not invoiced

An order closed too early could not be invoiced any more. A supply manager (app: `orders.close`, manager role) can now
**reopen** it with a reason: it goes back to confirmed, transfers and quantities do not change, and the reason is kept in
the change log. Closing an order whose delivered goods are not fully invoiced now asks first and shows how many items and
how much is left; the same amount is written in the order's messages. Upgrade `supply_order` and `supply_api`.

| Method | Change |
|---|---|
| `order_action` | `action: reopen` with `reason` (required) |
| `order_read` and every write returning an order | `uninvoiced_lines`, `uninvoiced_amount` |

## v4.8 — the same goods are invoiced once

A supply order and its sales (or purchase) order each counted only the invoices made from their own side, so the same
delivery could be invoiced twice. Every invoice and credit note line is now linked to both, whichever document was made
first; what one side has invoiced the other no longer offers. Posting an invoice that would bill more than was moved,
on top of another invoice, is refused and names that invoice. Existing invoices are linked on upgrade; amounts and
entries do not change. Upgrade `supply_order` in every database that uses it.

## v4.7 — partners' current accounts, one list of expenses, references on transfers

**Partners' accounts** — New app page: each owner's current account (or capital) with what they put in, took out and the
balance; money moves from a treasury to the account or back, with a receipt and a statement. A cash treasury cannot give
more than it has. An account becomes one of these by setting *Current Account Of* on it in Odoo (`account.account`).
New permissions `owners.view` and `owners.transfer`, given once to the roles that move money between treasuries.
**Expenses** — The app lists every expense of the company, made in Odoo or in the app, with the employee, who recorded it
and where. In Odoo, Expenses opens on *All Expenses*, with the same two columns and filters.
**Transfers** — Every delivery and receipt shows its sales or purchase order and its supply order, and is found by them.
A return shows the order of the delivery it returns.

### API (`supply.api`)
| Method | Change |
|---|---|
| `picking_search`, `picking_read` | `sale_order`, `purchase_order`; search by their numbers |
| `expense_search` | all expenses; `query`, `source` (`app`/`odoo`); `employee`, `source`, `created_by`; `journal` may be null |
| `owner_accounts()`, `owner_statement(id, date_from, date_to)` | new |
| `owner_transfer(account_id, journal_id, direction, amount, date, ref)` | new, idempotent |

Upgrade `supply_api` and `supply_cash` in every database that uses them, then deploy the web app.

## v4.6 — transfers between treasuries, in Odoo

**New module `treasury_transfer`** — Accounting → Accounting → Treasury Transfers: choose two treasuries and an amount,
see both balances before and after, confirm. Both entries are made, posted and matched together, or none is. Numbered
documents with a printed receipt. A cash treasury cannot send more than it has; a bank only warns. Bookkeepers make and
confirm transfers, accounting managers cancel them (both entries at once; one side cannot be undone alone).

**The app** — its transfers are the same documents under the same rules. Closing a van still moves the counted cash even
when the records say less.

Transfers made before are filed on install. Install `treasury_transfer`; upgrade `supply_cash` and `supply_van`.

## v4.5.1 — units

**Odoo screens** — Pre-deliveries, pre-receipts and supply orders offer only the units set on the item
(and its vendors' on a purchase), not every unit of the system. Upgrade `supply_order` and
`advance_logistics_billing`.

## v4.5 — pre-deliveries without prices

**A level without prices** — Whoever hands the goods over can create and validate a pre-delivery (or pre-receipt)
without seeing a price, a discount or an amount.
- **App**: new permissions `predelivery.prices` and `prereceipt.prices`, each together with the general price permission
  (`prices.sale` / `prices.cost`). Given once to the roles that saw these prices until now; untick them where needed.
- **Odoo**: new first level *Operator (no prices)* under Pre-Delivery and Pre-Receipt. Prices are closed on the fields
  themselves (screens, export, API); orders, invoices and payments are made by the module but stay out of reach. This
  level cannot cancel a validated document. Existing users keep their level, now named *User (sees prices)*. Do not add
  an Inventory right to such a user: Odoo lets inventory users read sales orders with their amounts.
**Agreed prices stay** — When someone without prices changes a quantity, the price that was agreed is kept.
**Printed document** — Shows the item names, the titles and the order again (they were empty on Odoo 20), and no prices for
who may not see them.

Upgrade `advance_logistics_billing` (`supply_advance` follows).

## v4.4 — the salesman's van, and work without a network

**Salesman mode** (`/van`) — A phone screen for a van salesman: today's route in order, sell from the van, collect,
record a visit without a sale, a receipt to print or send, and what is in the van (goods and cash). It needs a network
once, then opens and works without one; what was done is sent by itself, in order, and never twice.
**Vans and custody** (`/vans`) — Each van has a salesman, a warehouse, a cash box of its own and a route with its days.
At the end of the day the salesman counts the cash and the goods; the manager accepts, and the cash moves to the
company's cash box. A shortage stays in the van's cash box; differences in goods are only recorded.
**Counting without a network** — A warehouse count that was opened keeps its entries on the device and saves them when
the network returns.
**Waiting work** — A bar shows what was not sent yet and what Odoo refused, with the reason; signing out asks first.
**Permissions** — New: `van.use`, `van.price`, `van.manage` (given once to the matching built-in roles).

**Arabic messages** — What `supply_cash`, `supply_advance` and `supply_van` answer is translated.

Limits: a van sale is without taxes, like the app's other sales; closing the day and validating a transfer need a
network; ordinary sales and supply orders do not work without one. A sale is recorded even if the van's stock in Odoo
is too low, because the goods were already handed over.

### New Odoo module `supply_van`
Install it (`-i supply_van`); it needs `supply_cash`. Models: `supply.van`, `supply.van.visit`, `supply.van.close`.

### API (`supply.api`)
| Method | Change |
|---|---|
| `van_pack()` | new: everything the phone keeps for the day |
| `van_sale`, `van_collect`, `van_visit` | new; `key` is kept forever, so sending again returns the first result |
| `van_close_submit`, `van_close_search`, `van_close_accept`, `van_close_reject` | new |
| `van_list`, `van_save(values, id)` | new |

## v4.3 — customers, collecting, stock

**Collect from the invoice** — One button takes the whole amount or a part into a cash box, matched to the invoice at
once; vendor bills are paid the same way. A receipt opens, ready to print or send.
**Customers and vendors** — One page per partner: balance, overdue, credit limit, what they order and at which last
price, last orders and invoices. Picking a late customer, or one over the limit, shows a warning; it never blocks.
Who may not see the ledger gets the warning without amounts.
**Repeat** — "Repeat last order" and "New order like this" fill a new document at today's prices.
**Stock levels** — Per warehouse: on hand, available, how many days it lasts; shortages, negative and slow items.
**WhatsApp** — Invoices, receipts, statements and customer pages open WhatsApp with the message written; on a phone the
invoice PDF goes along. Nothing is sent by the app itself.
**Permissions** — New: `partners.view`, `partners.edit` (given once to the matching built-in roles).

### API (`supply.api`)
| Method | Change |
|---|---|
| `invoice_pay(id, journal_id, amount, date, ref)`, `cash_read(id)` | new |
| `partner_search`, `partner_status`, `partner_profile`, `partner_update` | new |
| `order_template(source, kind, partner_id or order_id)` | new: the lines of an older order, without prices |
| `stock_search(query, warehouse_id, view, sort)` | new |

## v4.2 — comfort: lists, dashboard, nothing lost

**Lists** — Orders, sales, purchases, pre-deliveries, pre-receipts, invoices, transfers, cash, expenses and balances
share one toolbar: search, filters, period, order, and an Excel file of the same rows (amounts only for who may see
prices). Everything is in the address, so a filtered list can be shared or bookmarked.
**Dashboard** — Covers plain sales and purchases, pre-deliveries, pre-receipts and overdue invoices, each only for who
has that permission. A user without the orders screen starts on the first screen they have.
**Nothing lost** — Leaving a page with unsaved entries asks first (links, back button, sign-out, closing the tab).
A form dialog with entries closes only by its buttons. Confirming an order shows a summary first; an empty price is
refused and a zero price is pointed out.
**New operation** — One button on every screen explains the eight documents and when to use each.
**Phone** — Tables become cards; no sideways scrolling.
**Accounts** — "My account" changes the password; a new password signs the other devices out.
**Errors** — Arabic pages for a wrong address, a failed screen, and loading.

### API (`supply.api`)
| Method | Change |
|---|---|
| `order_search`, `trade_search`, `invoice_search`, `picking_search`, `advance_search`, `cash_search`, `expense_search` | `date_from`, `date_to` (the caller's days), `sort` = new, old, high, low, partner |
| `trade_search` / `invoice_search` / `cash_search` | `invoice_status` / `overdue` / `query` |
| `dashboard(sections=…)` | new sections: `sales`, `purchases`, `customer_invoices`, `vendor_invoices`, `predelivery`, `prereceipt` |

## v4.1 — correct quantities, prices and stock

**Scanning** — A barcode gun faster than the network loses nothing: codes wait in a queue. Packaging (carton) barcodes
are understood everywhere and count as what they hold; a loose piece never becomes a carton.
**Warehouse** — Every order asks for its warehouse (no silent default) and moves stock there. Supply orders have a
`warehouse_id`; it can be changed from the web app while no transfer is open.
**Prices** — New documents show the customer's pricelist price (or the vendor's price) for that quantity and unit, and
warn when the warehouse has less than asked. A price typed by hand is never replaced.
**Counting** — Starts from zero; what Odoo reserved is only a hint. Only counted items move.
**Protection** — Printed invoices and invoice screens follow the price permissions; five wrong passwords make the name
wait 15 minutes; `PUBLIC_URL` sends unencrypted visits to the https address; security headers.
**Dates** — One time zone (`APP_TZ`) on the server and every device.

### API (`supply.api`)
| Method | Change |
|---|---|
| `order_create`, `trade_create` | `warehouse_id` (required when there are several warehouses) |
| `order_update(id, values)`, `trade_update(kind, id, values)` | new: warehouse, reference, note |
| `price_quote(kind, items, partner_id, warehouse_id)` | new: price, discount, available quantity per item |
| `lookup` | `partner_id`, `warehouse_id`; exact and packaging barcodes first; `available`, `storable`, `discount` |
| product | `barcodes: [{barcode, uom_id, uom, ratio}]` |
| transfer move | `uom_id`, `uom_ratio`, `pack`; `picked` tells a count from a reservation |
| `picking_validate` | moves only `picked` items; `nothing_to_do` when there are none |

# Changes

The version before each release is kept as a git tag (`v3.0-before-audit-fixes`, then `v4.x`).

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

from datetime import timedelta

from odoo import _, api, fields, models
from odoo.fields import Domain

from .supply_api import ApiError, endpoint

VIEWS = ('all', 'low', 'negative', 'slow')
WINDOW = 90  # days of deliveries the daily use is measured on
COVER = 14   # an item whose stock lasts fewer days than this is short
SLOW = 60    # days without a delivery


class SupplyApiStock(models.AbstractModel):
    _inherit = 'supply.api'

    @api.model
    @api.readonly
    @endpoint()
    def stock_search(self, query=None, warehouse_id=None, view='all', offset=0, limit=50, sort=None):
        """Stock per item and warehouse.

        ``view``: ``low`` = something is needed and what is free lasts less than two weeks (or is under the
        reordering minimum); ``negative`` = Odoo counts less than nothing; ``slow`` = in stock, nothing delivered
        for 60 days. ``sort``: ``name`` (default), ``high`` / ``low`` (quantity), ``value``.
        With ``warehouse_id`` every figure is that warehouse's alone."""
        if view not in VIEWS:
            raise ApiError('validation_error', _("Unknown view: %s", view), 'view')
        limit, offset = max(1, min(int(limit or 50), 200)), int(offset or 0)
        warehouses = self.env['stock.warehouse'].search([('company_id', '=', self.env.company.id)])
        if warehouse_id:
            warehouses &= self._get('stock.warehouse', warehouse_id, 'warehouse_id')
        Product = self.env['product.product']
        goods = [('type', '=', 'consu'), ('is_storable', '=', True)]
        query = (query or '').strip()
        products = self._search_any_language('product.product', ['name'], ['default_code', 'barcode', 'product_uom_ids.barcode'],
                                             query, goods, 5000, 'default_code, name, id') if query \
            else Product.search(goods, order='default_code, name, id')
        ids = Domain('product_id', 'in', products.ids)

        held = {}  # product id → {warehouse id: [on hand, reserved]}
        inside = Domain('location_id.warehouse_id', 'in', warehouses.ids) & Domain('location_id.usage', '=', 'internal')
        for product, location, quantity, reserved in self.env['stock.quant']._read_group(
                ids & inside, ['product_id', 'location_id'], ['quantity:sum', 'reserved_quantity:sum']):
            row = held.setdefault(product.id, {}).setdefault(location.warehouse_id.id, [0.0, 0.0])
            row[0] += quantity
            row[1] += reserved
        now = fields.Datetime.now()
        out = Domain('state', '=', 'done') & Domain('location_id.warehouse_id', 'in', warehouses.ids) \
            & Domain('location_dest_id.usage', 'in', ('customer', 'production'))
        Move = self.env['stock.move']
        used = {p.id: q for p, q in Move._read_group(
            ids & out & Domain('date', '>=', now - timedelta(days=WINDOW)), ['product_id'], ['product_qty:sum'])}
        last = {p.id: d for p, d in Move._read_group(ids & out, ['product_id'], ['date:max'])}
        minimum = {p.id: q for p, q in self.env['stock.warehouse.orderpoint']._read_group(
            ids & Domain('warehouse_id', 'in', warehouses.ids), ['product_id'], ['product_min_qty:sum'])}

        rows, counts = [], dict.fromkeys(VIEWS, 0)
        for product in products:
            stock = held.get(product.id, {})
            on_hand = sum(q for q, _r in stock.values())
            free = on_hand - sum(r for _q, r in stock.values())
            daily = used.get(product.id, 0.0) / WINDOW
            least = minimum.get(product.id, 0.0)
            since = last.get(product.id)
            is_in = {
                'all': True,
                'low': (daily > 0 and free < daily * COVER) or (least > 0 and free < least),
                'negative': any(q < -1e-6 for q, _r in stock.values()),
                'slow': on_hand > 1e-6 and (not since or since < now - timedelta(days=SLOW)),
            }
            for name in VIEWS:
                counts[name] += is_in[name]
            if is_in[view]:
                rows.append((product, stock, on_hand, free, daily, least, since))
        names = {w.id: w.name for w in warehouses}
        value = lambda r: max(r[2], 0.0) * r[0].standard_price
        total_value = sum(map(value, rows))
        if sort in ('high', 'low'):
            rows.sort(key=lambda r: r[2], reverse=sort == 'high')
        elif sort == 'value':
            rows.sort(key=value, reverse=True)
        elif sort not in (None, '', 'name'):
            raise ApiError('validation_error', _("Unknown sort: %s", sort), 'sort')
        elif view == 'low':
            rows.sort(key=lambda r: r[3] / r[4] if r[4] else 0.0)  # what runs out first
        data = [{
            'id': p.id, 'name': p.display_name, 'code': p.default_code or '', 'barcode': p.barcode or '', 'uom': p.uom_id.name,
            'on_hand': on_hand, 'free': free, 'minimum': least,
            'days_left': max(0, round(free / daily)) if daily else None, 'last_out': self._iso(since),
            'value': max(on_hand, 0.0) * p.standard_price,
            'warehouses': [{'id': w, 'name': names[w], 'on_hand': q, 'free': q - r} for w, (q, r) in stock.items()],
        } for p, stock, on_hand, free, daily, least, since in rows[offset:offset + limit]]
        return {'_page': {'data': data, 'total': len(rows), 'offset': offset, 'limit': limit,
                          'counts': counts, 'value_total': total_value,
                          'warehouses': [{'id': w.id, 'name': w.name} for w in warehouses]}}

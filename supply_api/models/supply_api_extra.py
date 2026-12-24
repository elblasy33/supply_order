from odoo import _, api, fields, models
from odoo.fields import Domain
from odoo.tools import float_compare

from odoo.addons.supply_order.models.unit_tools import to_whole_units

from .supply_api import ApiError, endpoint

INVOICE_TYPES = {'customer': ('out_invoice', 'out_refund'), 'vendor': ('in_invoice', 'in_refund')}
MOVE_KIND = {'out_invoice': 'invoice', 'out_refund': 'credit_note', 'in_invoice': 'vendor_bill',
             'in_refund': 'vendor_credit_note'}


class SupplyApiExtra(models.AbstractModel):
    """Order taxes switch, returns from the order, item price history, transfers between warehouses,
    read-only invoices and the workflow settings."""
    _inherit = 'supply.api'

    # ---- order: taxes and returns ------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def order_set_taxes(self, id, with_taxes):
        order = self._get('supply.order', id)
        self._require('set_taxes', order)
        order.action_set_taxes(bool(with_taxes))
        return self._order_data(order)

    @api.model
    @endpoint(write=True)
    def order_return(self, id, lines):
        """Return part of what was delivered/received. ``lines``: ``[{line_id, quantity}]`` in each line's unit."""
        order = self._get('supply.order', id)
        self._require('return', order)
        quantities = {int(l['line_id']): float(l.get('quantity') or 0) for l in lines or []}
        if not set(quantities) <= set(order.line_ids.ids):
            raise ApiError('not_found', _("This item is not on the order."), 'line_id')
        returns = order.action_return(quantities)
        data = self._order_data(order)
        data['created'] = {'model': 'stock.picking', 'id': returns[:1].id, 'name': ', '.join(returns.mapped('name'))}
        return data

    # ---- item insight: prices and history -------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def product_insight(self, product_id, partner_id=None, limit=10):
        """Cost, list price, stock, vendor price lists and the last purchase / sale prices of an item
        (for ``partner_id`` first when given). The app hides what the user may not see."""
        product = self._get('product.product', product_id, 'product_id')
        limit = max(1, min(int(limit or 10), 30))
        partner = self.env['res.partner'].browse(int(partner_id)).exists() if partner_id else self.env['res.partner']

        def history(model, qty_field, state_field, states, date_field):
            Line = self.env[model]
            base = Domain('product_id', '=', product.id) & Domain(state_field, 'in', states)
            rows = Line.browse()
            if partner:
                rows = Line.search(base & Domain('order_id.partner_id', 'child_of', partner.commercial_partner_id.id),
                                   limit=limit, order='id desc')
            rows |= Line.search(base, limit=limit, order='id desc')
            return [{
                'order': {'id': l.order_id.id, 'name': l.order_id.name},
                'partner': {'id': l.order_id.partner_id.id, 'name': l.order_id.partner_id.display_name},
                'date': self._iso(l.order_id[date_field]), 'price_unit': l.price_unit, 'discount': l.discount,
                'quantity': l[qty_field], 'uom': l.product_uom_id.name if 'product_uom_id' in l._fields else l.uom_id.name,
                'currency': l.order_id.currency_id.name,
                'same_partner': bool(partner) and l.order_id.partner_id.commercial_partner_id == partner.commercial_partner_id,
            } for l in rows[:limit]]

        purchases = history('purchase.order.line', 'product_qty', 'order_id.state', ['purchase', 'done'], 'date_order') \
            if 'purchase.order.line' in self.env else []
        sales = history('sale.order.line', 'product_uom_qty', 'order_id.state', ['sale', 'done'], 'date_order') \
            if 'sale.order.line' in self.env else []
        sellers = product.seller_ids.filtered(lambda s: not s.product_id or s.product_id == product)
        return {
            'product': self._product(product),
            'cost': product.standard_price, 'sale_price': product.lst_price,
            'currency': self.env.company.currency_id.name,
            'on_hand': product.qty_available, 'forecast': product.virtual_available,
            'vendor_prices': [{'partner': {'id': s.partner_id.id, 'name': s.partner_id.display_name},
                               'price': s.price, 'min_qty': s.min_qty, 'currency': s.currency_id.name,
                               'delay': s.delay, 'date_start': str(s.date_start) if s.date_start else None,
                               'date_end': str(s.date_end) if s.date_end else None} for s in sellers],
            'purchase_history': purchases,
            'sale_history': sales,
        }

    # ---- transfers between warehouses -----------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def warehouse_list(self):
        return [{'id': w.id, 'name': w.name, 'code': w.code,
                 'location': {'id': w.lot_stock_id.id, 'name': w.lot_stock_id.display_name}}
                for w in self.env['stock.warehouse'].search([('company_id', 'in', self.env.companies.ids)])]

    @api.model
    @endpoint(write=True)
    def transfer_create(self, from_warehouse_id, to_warehouse_id, lines, note=None):
        """A transfer from one warehouse's stock to another's. ``lines``: ``[{product_id, quantity, uom_id?}]``.
        It is then counted and validated like any receipt or delivery."""
        self._require('transfer_create')
        source = self._get('stock.warehouse', from_warehouse_id, 'from_warehouse_id')
        target = self._get('stock.warehouse', to_warehouse_id, 'to_warehouse_id')
        if source == target:
            raise ApiError('validation_error', _("Choose two different warehouses."), 'to_warehouse_id')
        moves = []
        for item in lines or []:
            product = self._get('product.product', item.get('product_id'), 'product_id')
            qty = float(item.get('quantity') or 0)
            if float_compare(qty, 0, precision_digits=4) <= 0:
                raise ApiError('validation_error', _("The quantity must be greater than zero."), 'quantity')
            uom = self.env['uom.uom'].browse(int(item.get('uom_id') or 0)).exists() or product.uom_id
            if not uom._has_common_reference(product.uom_id):
                raise ApiError('validation_error', _("%s cannot be counted in that unit.", product.display_name), 'uom_id')
            moves.append((0, 0, {'product_id': product.id, 'product_uom_qty': to_whole_units(uom, qty, product.uom_id), 'uom_id': product.uom_id.id,
                                 'location_id': source.lot_stock_id.id, 'location_dest_id': target.lot_stock_id.id}))
        if not moves:
            raise ApiError('validation_error', _("Add at least one item."), 'lines')
        picking = self.env['stock.picking'].create({
            'picking_type_id': source.int_type_id.id,
            'location_id': source.lot_stock_id.id, 'location_dest_id': target.lot_stock_id.id,
            'origin': _("%(a)s → %(b)s", a=source.code, b=target.code), 'note': note or False,
            'move_ids': moves,
        })
        picking.action_confirm()
        picking.action_assign()
        return self._picking_data(picking)

    # ---- invoices (read only) -------------------------------------------------------------------
    def _invoice_data(self, move, detail=True):
        data = {
            'id': move.id, 'name': move.name or '', 'kind': MOVE_KIND.get(move.move_type, 'invoice'),
            'state': move.state, 'payment_state': move.payment_state,
            # a draft made by hand in Odoo may have no partner yet
            'partner': {'id': move.partner_id.id, 'name': move.partner_id.display_name or ''},
            'date': str(move.invoice_date) if move.invoice_date else None,
            'due': str(move.invoice_date_due) if move.invoice_date_due else None,
            'ref': move.ref or '', 'origin': move.invoice_origin or '', 'currency': move.currency_id.name,
            'amount_untaxed': move.amount_untaxed, 'amount_tax': move.amount_tax, 'amount_total': move.amount_total,
            'amount_residual': move.amount_residual,
            'supply_order': {'id': move.supply_order_id.id, 'name': move.supply_order_id.name}
            if 'supply_order_id' in move._fields and move.supply_order_id else None,
        }
        if detail:
            data['lines'] = [{
                'id': l.id, 'product': self._product(l.product_id) if l.product_id else None, 'label': l.name or '',
                'quantity': l.quantity, 'uom': l.product_uom_id.name or '', 'price_unit': l.price_unit,
                'discount': l.discount, 'taxes': l.tax_ids.mapped('name'), 'subtotal': l.price_subtotal,
                'total': l.price_total,
            } for l in move.invoice_line_ids.filtered(lambda l: l.display_type == 'product')]
            data['partner_phone'] = move.commercial_partner_id.phone or ''
            data['narration'] = move.narration and str(move.narration) or ''
        return data

    def _invoice_overdue(self):
        return Domain('state', '=', 'posted') & Domain('payment_state', 'in', ['not_paid', 'partial']) \
            & Domain('invoice_date_due', '<', fields.Date.context_today(self))

    @api.model
    @api.readonly
    @endpoint()
    def invoice_search(self, kind=None, query=None, state=None, payment_state=None, partner_id=None,
                       date_from=None, date_to=None, offset=0, limit=50, sort=None, overdue=False):
        types = INVOICE_TYPES.get(kind) or INVOICE_TYPES['customer'] + INVOICE_TYPES['vendor']
        domain = Domain('move_type', 'in', list(types))
        if state:
            domain &= Domain('state', 'in', state if isinstance(state, list) else [state])
        if payment_state:
            domain &= Domain('payment_state', 'in', payment_state if isinstance(payment_state, list) else [payment_state])
        if partner_id:
            domain &= Domain('partner_id', 'child_of', int(partner_id))
        domain &= self._search_period('invoice_date', date_from, date_to, is_date=True)
        if overdue:
            domain &= self._invoice_overdue()
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('partner_id.name', 'ilike', query)
                       | Domain('ref', 'ilike', query) | Domain('invoice_origin', 'ilike', query))
        Move = self.env['account.move']
        limit = max(1, min(int(limit or 50), 200))
        rows = Move.search(domain, offset=int(offset or 0), limit=limit, order=self._search_sort(sort, 'invoice_date', 'amount_total'))
        return {'_page': {'data': [self._invoice_data(m, detail=False) for m in rows],
                          'total': Move.search_count(domain), 'offset': int(offset or 0), 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def invoice_read(self, id):
        move = self._get('account.move', id)
        if move.move_type not in INVOICE_TYPES['customer'] + INVOICE_TYPES['vendor']:
            raise ApiError('not_found', _("This is not an invoice."))
        return self._invoice_data(move)

    # ---- workflow settings ----------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def workflow_settings(self):
        return self.env['supply.order']._workflow_settings()

    @api.model
    @endpoint(write=True)
    def workflow_settings_save(self, values):
        self._require('workflow_settings')
        unknown = set(values or {}) - set(self.env['supply.order'].WORKFLOW_PARAMS)
        if unknown:
            raise ApiError('validation_error', _("Unknown setting: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        return self.env['supply.order']._set_workflow_settings(values or {})

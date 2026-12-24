from odoo import _, api, models, Command
from odoo.fields import Domain
from odoo.tools import float_compare

from odoo.addons.supply_order.models.unit_tools import to_whole_units

from .supply_api import ApiError, endpoint, ROLE_MATRIX

ROLE_MATRIX.update({
    'trade_edit': {'sales', 'manager'},
    'trade_confirm': {'sales', 'manager'},
    'trade_cancel': {'sales', 'manager'},
    'trade_invoice': {'accountant', 'manager'},
    'trade_return': {'warehouse', 'manager'},
})


class Kind:
    """What differs between a sales order and a purchase order."""

    def __init__(self, kind, model, line_model, qty, uom, moved, partner_ref, confirmed, editable):
        self.kind, self.model, self.line_model = kind, model, line_model
        self.qty, self.uom, self.moved, self.partner_ref = qty, uom, moved, partner_ref
        self.confirmed, self.editable = confirmed, editable


KINDS = {
    'sale': Kind('sale', 'sale.order', 'sale.order.line', 'product_uom_qty', 'product_uom_id', 'qty_delivered',
                 'client_order_ref', ('sale',), ('draft', 'sent', 'sale')),
    'purchase': Kind('purchase', 'purchase.order', 'purchase.order.line', 'product_qty', 'uom_id', 'qty_received',
                     'partner_ref', ('purchase',), ('draft', 'sent', 'purchase')),
}


class SupplyApiTrade(models.AbstractModel):
    """Plain sales and purchase orders, run by Odoo's own rules (order → delivery/receipt → invoice), with the
    same automatic options as supply orders (deliver/receive and invoice at confirmation)."""
    _inherit = 'supply.api'

    # ---- helpers ----------------------------------------------------------------------------
    def _kind(self, kind):
        if kind not in KINDS:
            raise ApiError('validation_error', _("kind must be 'sale' or 'purchase'."), 'kind')
        return KINDS[kind]

    def _trade(self, kind, order_id):
        k = self._kind(kind)
        return k, self._get(k.model, order_id)

    def _product_taxes(self, order, product, k):
        taxes = product.taxes_id if k.kind == 'sale' else product.supplier_taxes_id
        taxes = taxes.filtered(lambda t: t.company_id in order.company_id.parent_ids)
        return order.fiscal_position_id.map_tax(taxes) if order.fiscal_position_id else taxes

    def _apply_taxes(self, order, k):
        """Lines follow the order's switch: no taxes at all, or the product taxes."""
        for line in order.order_line.filtered(lambda l: not l.display_type and l.product_id):
            line.tax_ids = self._product_taxes(order, line.product_id, k) if order.app_with_taxes else False

    def _trade_line_vals(self, k, values, order=None):
        allowed = {'product_id', 'quantity', 'uom_id', 'price_unit', 'discount', 'note', 'lot_id', 'lot_name'}
        unknown = set(values or {}) - allowed
        if unknown:
            raise ApiError('validation_error', _("Unknown line field: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        vals = {}
        if 'product_id' in values:
            vals['product_id'] = self._get('product.product', values['product_id'], 'product_id').id
        if 'quantity' in values:
            qty = float(values['quantity'] or 0)
            if float_compare(qty, 0, precision_digits=4) <= 0:
                raise ApiError('validation_error', _("The quantity must be greater than zero."), 'quantity')
            vals[k.qty] = qty
        if values.get('uom_id'):
            vals[k.uom] = self._get('uom.uom', values['uom_id'], 'uom_id').id
        for src, dst in (('price_unit', 'price_unit'), ('discount', 'discount')):
            if src in values and values[src] is not None:
                vals[dst] = float(values[src])
        if values.get('note'):
            vals['name'] = values['note']
        if 'lot_id' in values:
            vals['lot_id'] = self._get('stock.lot', values['lot_id'], 'lot_id').id if values['lot_id'] else False
        if 'lot_name' in values:
            vals['lot_name'] = (values['lot_name'] or '').strip() or False
        return vals

    def _trade_allowed(self, order, k):
        state = order.state
        actions = ['print']
        if state in ('draft', 'sent'):
            actions += ['edit', 'add_line', 'remove_line', 'confirm', 'cancel']
            if not order.invoice_ids:
                actions.append('set_taxes')
        elif state in k.confirmed:
            if not order.locked:
                actions += ['edit', 'add_line']
            if order.invoice_status == 'to invoice':
                actions.append('create_invoice')
            if not order.invoice_ids.filtered(lambda m: m.state == 'posted') \
                    and not order.picking_ids.filtered(lambda p: p.state == 'done'):
                actions.append('cancel')
            if any(l[k.moved] > 0 for l in order.order_line):
                actions.append('return')
        elif state == 'cancel':
            actions.append('draft')
        matrix = {'edit': 'trade_edit', 'add_line': 'trade_edit', 'remove_line': 'trade_edit', 'set_taxes': 'trade_edit',
                  'confirm': 'trade_confirm', 'cancel': 'trade_cancel', 'draft': 'trade_cancel',
                  'create_invoice': 'trade_invoice', 'return': 'trade_return', 'print': None}
        return [a for a in actions if matrix.get(a) is None or self._role_allows(matrix[a])]

    def _trade_data(self, order, k, detail=True):
        moved = 'delivery_status' if k.kind == 'sale' else 'receipt_status'
        data = {
            'id': order.id, 'name': order.name, 'kind': k.kind, 'state': order.state,
            'partner': {'id': order.partner_id.id, 'name': order.partner_id.display_name},
            'warehouse': self._warehouse_data(self._trade_warehouse(order, k)),
            'date_order': self._iso(order.date_order), 'currency': order.currency_id.name,
            'partner_ref': order[k.partner_ref] or '', 'note': order.note and str(order.note) or '',
            'amount_untaxed': order.amount_untaxed, 'amount_tax': order.amount_tax, 'amount_total': order.amount_total,
            'invoice_status': order.invoice_status or 'no', 'move_status': order[moved] or 'pending',
            'with_taxes': order.app_with_taxes, 'locked': order.locked,
            'supply_order': {'id': order.supply_order_id.id, 'name': order.supply_order_id.name}
            if order.supply_order_id else None,
            'line_count': len(order.order_line.filtered(lambda l: not l.display_type)),
        }
        if detail:
            data['lines'] = [{
                'id': l.id, 'product': self._product(l.product_id, l[k.uom], k.kind == 'purchase'), 'note': l.name or '',
                'lot': {'id': l.lot_id.id, 'name': l.lot_id.name, 'expiration_date': self._iso(l.lot_id.expiration_date)}
                if l.lot_id else None, 'lot_name': l.lot_name or '',
                'quantity': l[k.qty], 'uom': l[k.uom].name, 'uom_id': l[k.uom].id,
                'qty_moved': l[k.moved], 'qty_invoiced': l.qty_invoiced,
                'price_unit': l.price_unit, 'discount': l.discount, 'taxes': l.tax_ids.mapped('name'),
                'subtotal': l.price_subtotal, 'total': l.price_total,
            } for l in order.order_line.filtered(lambda l: not l.display_type and l.product_id)]
            data['pickings'] = [{'id': p.id, 'name': p.name, 'state': p.state,
                                 'kind': {'outgoing': 'delivery', 'incoming': 'receipt'}.get(p.picking_type_code, 'internal')}
                                for p in order.picking_ids.sorted('id')]
            data['invoices'] = [{'id': m.id, 'name': m.name or '', 'state': m.state, 'move_type': m.move_type,
                                 'amount_total': m.amount_total, 'payment_state': m.payment_state}
                                for m in order.invoice_ids.sorted('id')]
            data['allowed_actions'] = self._trade_allowed(order, k)
        return data

    def _trade_warehouse(self, order, k):
        return order.warehouse_id if k.kind == 'sale' else order.picking_type_id.warehouse_id

    def _trade_warehouse_vals(self, warehouse, k):
        return {'warehouse_id': warehouse.id} if k.kind == 'sale' else {'picking_type_id': warehouse.in_type_id.id}

    # ---- reading ----------------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def trade_search(self, kind, query=None, state=None, offset=0, limit=50, date_from=None, date_to=None, sort=None,
                     invoice_status=None):
        k = self._kind(kind)
        domain = self._search_period('date_order', date_from, date_to)
        if invoice_status:
            domain &= Domain('invoice_status', '=', invoice_status)
        if state:
            domain &= Domain('state', 'in', state if isinstance(state, list) else [state])
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('partner_id.name', 'ilike', query)
                       | Domain(k.partner_ref, 'ilike', query) | Domain('order_line.product_id.name', 'ilike', query))
        Order = self.env[k.model]
        limit = max(1, min(int(limit or 50), 200))
        rows = Order.search(domain, offset=int(offset or 0), limit=limit, order=self._search_sort(sort, 'date_order', 'amount_total'))
        return {'_page': {'data': [self._trade_data(o, k, detail=False) for o in rows],
                          'total': Order.search_count(domain), 'offset': int(offset or 0), 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def trade_read(self, kind, id):
        k, order = self._trade(kind, id)
        return self._trade_data(order, k)

    # ---- writing -----------------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def trade_create(self, kind, partner_id, lines, with_taxes=False, partner_ref=None, note=None, warehouse_id=None):
        k = self._kind(kind)
        self._require('trade_edit')
        partner = self._get('res.partner', partner_id, 'partner_id')
        if not lines:
            raise ApiError('validation_error', _("Add at least one item."), 'lines')
        order = self.env[k.model].create({
            **self._trade_warehouse_vals(self._warehouse(warehouse_id), k),
            'partner_id': partner.id, k.partner_ref: partner_ref or False, 'note': note or False,
            'app_with_taxes': bool(with_taxes),
            'order_line': [Command.create(self._trade_line_vals(k, l)) for l in lines],
        })
        self._apply_taxes(order, k)
        return self._trade_data(order, k)

    @api.model
    @endpoint(write=True)
    def trade_update(self, kind, id, values):
        """Change the header of a quotation: ``warehouse_id``, ``partner_ref``, ``note``."""
        k, order = self._trade(kind, id)
        self._require('trade_edit')
        if order.state not in ('draft', 'sent'):
            raise ApiError('user_error', _("This order can no longer be changed."))
        vals = self._header_vals(values, {'partner_ref': k.partner_ref, 'note': 'note'})
        warehouse = vals.pop('warehouse_id', None)
        if warehouse:
            vals.update(self._trade_warehouse_vals(self.env['stock.warehouse'].browse(warehouse), k))
        order.write(vals)
        return self._trade_data(order, k)

    def _editable(self, order, k):
        if order.state not in k.editable or order.locked:
            raise ApiError('user_error', _("This order can no longer be changed."))

    @api.model
    @endpoint(write=True)
    def trade_line_add(self, kind, order_id, line):
        k, order = self._trade(kind, order_id)
        self._require('trade_edit')
        self._editable(order, k)
        vals = self._trade_line_vals(k, line)
        if 'product_id' not in vals:
            raise ApiError('validation_error', _("Choose an item."), 'product_id')
        new = self.env[k.line_model].create(dict(vals, order_id=order.id))
        new.tax_ids = self._product_taxes(order, new.product_id, k) if order.app_with_taxes else False
        return self._trade_data(order, k)

    @api.model
    @endpoint(write=True)
    def trade_line_update(self, kind, line_id, values):
        k = self._kind(kind)
        line = self._get(k.line_model, line_id, 'line_id')
        self._require('trade_edit')
        self._editable(line.order_id, k)
        vals = self._trade_line_vals(k, values)
        if 'product_id' in vals and line.order_id.state not in ('draft', 'sent'):
            raise ApiError('user_error', _("The item of a confirmed order cannot be changed."), 'product_id')
        if k.qty in vals and float_compare(vals[k.qty], line[k.moved], precision_digits=4) < 0:
            raise ApiError('user_error', _("%(item)s: %(done)s were already moved, the quantity cannot go below that.",
                                           item=line.product_id.display_name, done=line[k.moved]), 'quantity')
        price = vals.get('price_unit')
        line.write(vals)
        if price is not None and line.price_unit != price:  # a unit change recomputes the price: keep the app's
            line.price_unit = price
        return self._trade_data(line.order_id, k)

    @api.model
    @endpoint(write=True)
    def trade_line_remove(self, kind, line_id):
        k = self._kind(kind)
        line = self._get(k.line_model, line_id, 'line_id')
        order = line.order_id
        self._require('trade_edit')
        if order.state not in ('draft', 'sent'):
            raise ApiError('user_error', _("Items of a confirmed order cannot be removed; lower the quantity instead."))
        line.unlink()
        return self._trade_data(order, k)

    @api.model
    @endpoint(write=True)
    def trade_scan(self, kind, order_id, code):
        """A scanned code on a quotation: item barcode/code (adds it or +1), lot/serial number (fills the line of its
        item, or adds it), or — on a purchase — a new lot number for the last tracked item still without one."""
        k, order = self._trade(kind, order_id)
        self._require('trade_edit')
        if order.state not in ('draft', 'sent'):
            raise ApiError('user_error', _("Items are scanned on the quotation, before confirming."))
        code = (code or '').strip()
        if not code:
            raise ApiError('validation_error', _("Nothing was scanned."), 'code')
        before = {l.id: (l[k.qty], l.lot_id.id, l.lot_name) for l in order.order_line}
        product = order._scan_find_product(code) or order._scan_find_packaging(code).product_id
        lots = order._scan_find_lot(code) if not product else self.env['stock.lot']
        warning = order._scan_process(code)
        if not order.app_with_taxes:
            order.order_line.filtered(lambda l: l.id not in before).tax_ids = False
        after = {l.id: (l[k.qty], l.lot_id.id, l.lot_name) for l in order.order_line}
        if warning:
            outcome = 'unknown' if not (product or lots) else ('ambiguous' if len(lots) > 1 else 'rejected')
            message = warning['warning']['message']
        else:
            added = set(after) - set(before)
            changed = [i for i in after if i in before and after[i] != before[i]]
            message = ''
            if product:
                outcome = 'product_added' if added else 'quantity_increased'
            elif lots:
                outcome = 'lot_added' if added else ('lot_attached' if changed and after[changed[0]][1] != before[changed[0]][1]
                                                     else 'quantity_increased')
            else:
                outcome = 'new_lot_name'
        return {'outcome': outcome, 'message': message, 'order': self._trade_data(order, k)}

    @api.model
    @endpoint(write=True)
    def trade_set_taxes(self, kind, id, with_taxes):
        k, order = self._trade(kind, id)
        self._require('trade_edit')
        if order.state not in ('draft', 'sent') or order.invoice_ids:
            raise ApiError('user_error', _("Taxes can only be switched before the order is confirmed."))
        order.app_with_taxes = bool(with_taxes)
        self._apply_taxes(order, k)
        return self._trade_data(order, k)

    # ---- workflow ----------------------------------------------------------------------------------
    def _trade_invoice(self, order, k):
        """Invoice (or credit note) what Odoo says is to invoice, by its own invoicing policy."""
        before = order.invoice_ids
        if k.kind == 'sale':
            order._create_invoices(final=True)
        else:
            order.action_create_invoice()
        return order.invoice_ids - before

    def _trade_auto(self, order, k):
        settings = self.env['supply.order']._workflow_settings()
        if not (settings['auto_delivery'] if k.kind == 'sale' else settings['auto_receipt']):
            return ''
        notes = []
        for picking in order.picking_ids.filtered(lambda p: p.state not in ('done', 'cancel')):
            if picking.state in ('confirmed', 'waiting'):
                picking.action_assign()
            reason = self.env['supply.order']._auto_validate(picking)
            if reason:
                notes.append(_("%(picking)s was left for the warehouse: %(reason)s", picking=picking.name, reason=reason))
        if settings['auto_invoice'] and order.invoice_status == 'to invoice':
            moves = self._trade_invoice(order, k)
            if settings['auto_post_invoice']:
                self.env['supply.order']._post_invoices(moves)
        for note in notes:
            order.message_post(body=note)
        return ' '.join(notes)

    TRADE_ACTIONS = {
        'confirm': 'trade_confirm', 'cancel': 'trade_cancel', 'draft': 'trade_cancel', 'create_invoice': 'trade_invoice',
    }

    @api.model
    @endpoint(write=True)
    def trade_action(self, kind, id, action):
        k, order = self._trade(kind, id)
        if action not in self.TRADE_ACTIONS:
            raise ApiError('validation_error', _("Unknown action: %s", action), 'action')
        self._require(self.TRADE_ACTIONS[action])
        created, note = None, ''
        if action == 'confirm':
            if not order.order_line.filtered(lambda l: l.product_id):
                raise ApiError('user_error', _("Add at least one item before confirming."))
            result = order.action_confirm() if k.kind == 'sale' else order.button_confirm()
            if isinstance(result, dict) and result.get('res_model'):
                raise ApiError('user_error', _("Odoo asked for an extra confirmation on this order; complete it in Odoo."))
            note = self._trade_auto(order, k)
        elif action == 'cancel':
            result = order.action_cancel() if k.kind == 'sale' else order.button_cancel()
            if isinstance(result, dict) and result.get('res_model'):
                raise ApiError('user_error', _("Odoo asked for an extra confirmation to cancel; complete it in Odoo."))
        elif action == 'draft':
            order.action_draft() if k.kind == 'sale' else order.button_draft()
        elif action == 'create_invoice':
            if order.invoice_status != 'to invoice':
                raise ApiError('nothing_to_do', _("Nothing to invoice for now."))
            moves = self._trade_invoice(order, k)
            if moves:
                created = {'model': 'account.move', 'id': moves[:1].id, 'name': ', '.join(m.name or '' for m in moves)}
        data = self._trade_data(order, k)
        if created:
            data['created'] = created
        if note:
            data['notice'] = note
        return data

    @api.model
    @endpoint(write=True)
    def trade_return(self, kind, id, lines):
        """Return part of what was delivered/received: ``lines`` = ``[{line_id, quantity}]`` in each line's unit.
        Odoo then counts it in the delivered/received quantity; the credit note follows its invoicing policy."""
        k, order = self._trade(kind, id)
        self._require('trade_return')
        wanted = {}
        for item in lines or []:
            line = order.order_line.filtered(lambda l: l.id == int(item.get('line_id') or 0))
            if not line:
                raise ApiError('not_found', _("This item is not on the order."), 'line_id')
            qty = float(item.get('quantity') or 0)
            if float_compare(qty, line[k.moved], precision_digits=4) > 0:
                raise ApiError('validation_error', _("%(item)s: only %(done)s can be returned.",
                                                     item=line.product_id.display_name, done=line[k.moved]), 'quantity')
            if qty > 0:
                wanted[line] = qty
        if not wanted:
            raise ApiError('validation_error', _("Choose a quantity to return."), 'lines')
        forward = (lambda m: m.location_dest_id.usage == 'customer') if k.kind == 'sale' \
            else (lambda m: m.location_id.usage == 'supplier')
        line_field = 'sale_line_id' if k.kind == 'sale' else 'purchase_line_id'
        returns = self.env['stock.picking']
        for picking in order.picking_ids.filtered(lambda p: p.state == 'done').sorted('date_done', reverse=True):
            take = {}
            for move in picking.move_ids.filtered(lambda m: m.state == 'done' and m[line_field] in wanted and forward(m)):
                line = move[line_field]
                if float_compare(wanted[line], 0, precision_digits=4) <= 0:
                    continue
                done_back = sum(move.returned_move_ids.filtered(lambda r: r.state == 'done').mapped('quantity'))
                avail = move.uom_id._compute_quantity(move.quantity - done_back, line[k.uom], round=False)
                qty = min(avail, wanted[line])
                if float_compare(qty, 0, precision_digits=4) <= 0:
                    continue
                wanted[line] -= qty
                in_move = to_whole_units(line[k.uom], qty, move.uom_id)
                if float_compare(in_move, 0, precision_digits=4) > 0:
                    take[move] = in_move
            if not take:
                continue
            ret = picking._create_return()
            for rmove in ret.move_ids:
                orig = rmove.origin_returned_move_id
                if orig not in take:
                    rmove.unlink()
                    continue
                rmove.write({'product_uom_qty': take[orig], 'to_refund': True, line_field: orig[line_field].id})
            ret.action_confirm()
            ret.action_assign()
            for rmove in ret.move_ids:
                orig = rmove.origin_returned_move_id
                if rmove.product_id.tracking:
                    remaining = rmove.product_uom_qty
                    rmove.move_line_ids.unlink()
                    for ml in orig.move_line_ids:
                        part = min(ml.quantity, remaining)
                        if part > 0:
                            self.env['stock.move.line'].create(dict(rmove._prepare_move_line_vals(), quantity=part,
                                                                    lot_id=ml.lot_id.id))
                            remaining -= part
                else:
                    rmove.quantity = rmove.product_uom_qty
                rmove.picked = True
            ret.with_context(skip_backorder=True, skip_sms=True).button_validate()
            returns |= ret
        if not returns:
            raise ApiError('nothing_to_do', _("Nothing could be returned."))
        order.message_post(body=_("Returned via %s.", ", ".join(returns.mapped('name'))))
        settings = self.env['supply.order']._workflow_settings()
        if settings['auto_invoice'] and order.invoice_status == 'to invoice':
            moves = self._trade_invoice(order, k)
            if settings['auto_post_invoice']:
                self.env['supply.order']._post_invoices(moves)
        data = self._trade_data(order, k)
        data['created'] = {'model': 'stock.picking', 'id': returns[:1].id, 'name': ', '.join(returns.mapped('name'))}
        return data

from odoo import _, api, fields, models
from odoo.fields import Domain
from odoo.tools import float_compare

from odoo.addons.supply_api.controllers.main import PRINT_KINDS
from odoo.addons.supply_api.models.supply_api import ApiError, endpoint, ROLE_MATRIX

ROLE_MATRIX.update({
    'advance_edit': {'sales', 'warehouse', 'manager'},
    'advance_validate': {'manager'},
    'advance_cancel': {'manager'},
})
PRINT_KINDS.update({
    'advance_delivery': ('advance.delivery', 'advance_logistics_billing.report_advance_delivery'),
    'advance_receipt': ('advance.receipt', 'advance_logistics_billing.report_advance_receipt'),
})


class AdvanceKind:
    """What differs between a pre-delivery and a pre-receipt."""

    def __init__(self, kind, order_field):
        self.kind, self.order_field = kind, order_field
        self.model, self.line_model = 'advance.%s' % kind, 'advance.%s.line' % kind


ADVANCE_KINDS = {
    'delivery': AdvanceKind('delivery', 'sale_order_id'),
    'receipt': AdvanceKind('receipt', 'purchase_order_id'),
}


class AdvanceLogisticsMixin(models.AbstractModel):
    """Validating with ``supply_draft_documents`` in the context moves the goods only: the order, the invoice and
    the payment are left to whoever may approve them."""
    _inherit = 'advance.logistics.mixin'

    def _alb_as_drafts(self):
        return bool(self.env.context.get('supply_draft_documents'))

    def _alb_draft_transfer(self, order, picking_type, source, dest, partner, move_vals):
        """The transfer of an order that stays a quotation: its moves carry the order line, so that confirming the
        order later finds the goods already moved and asks for nothing more."""
        picking = self.env['stock.picking'].create({
            'picking_type_id': picking_type.id, 'partner_id': partner.id, 'origin': order.name,
            'location_id': source.id, 'location_dest_id': dest.id,
        })
        moves = []
        for line in order.order_line.filtered(lambda l: not l.display_type and l.product_id.type == 'consu'):
            moves.append(dict(move_vals(line, picking), picking_id=picking.id, location_id=source.id, location_dest_id=dest.id))
        if not moves:  # services only
            picking.unlink()
            return
        self.env['stock.move'].create(moves)
        picking.action_confirm()
        picking.action_assign()

    def _alb_process_pickings(self, pickings):
        """Goods in hand: they are moved at once, whatever the setting says of the transfers left to the warehouse."""
        if not self._alb_as_drafts():
            return super()._alb_process_pickings(pickings)
        for picking in pickings:
            reason = self.env['supply.order']._auto_validate(picking)
            if reason:
                self.message_post(body=_("%(picking)s was left for the warehouse: %(reason)s", picking=picking.name, reason=reason))

    def _alb_create_invoice(self, order):
        if not self._alb_as_drafts():
            return super()._alb_create_invoice(order)
        vals = dict(self._alb_prepare_invoice_vals(order), invoice_date=self.date, date=self.date)
        return self.env['account.move'].with_context(default_move_type=vals['move_type']).create(vals)

    def _alb_register_payment(self, invoice):
        """A draft invoice cannot be paid: the payment asked for stays written on the document."""
        if self._alb_as_drafts():
            return self.env['account.payment']
        return super()._alb_register_payment(invoice)


class AdvanceDelivery(models.Model):
    _inherit = 'advance.delivery'

    def _alb_confirm_order(self, order):
        if not self._alb_as_drafts():
            return super()._alb_confirm_order(order)
        warehouse = order.warehouse_id
        rule = self.env['supply.order']._get_delivery_rule(warehouse)
        partner = order.partner_shipping_id

        def vals(line, _picking):
            qty, uom = line.product_uom_id._adjust_uom_quantities(line.product_uom_qty, line.product_id.uom_id)
            return {'product_id': line.product_id.id, 'product_uom_qty': qty, 'uom_id': uom.id, 'sequence': line.sequence,
                    'sale_line_id': line.id, 'rule_id': rule.id, 'warehouse_id': warehouse.id, 'origin': order.name,
                    'partner_id': partner.id, 'company_id': order.company_id.id}
        kind = warehouse.out_type_id
        self._alb_draft_transfer(order, kind, kind.default_location_src_id, partner.property_stock_customer, partner, vals)

    def _alb_get_pickings(self, order):
        return order.order_line.move_ids.picking_id if self._alb_as_drafts() else super()._alb_get_pickings(order)

    def _alb_create_order(self):
        order = super()._alb_create_order()
        order.app_with_taxes = bool(self.line_ids.tax_ids)
        return order


class AdvanceReceipt(models.Model):
    _inherit = 'advance.receipt'

    def _alb_confirm_order(self, order):
        if not self._alb_as_drafts():
            return super()._alb_confirm_order(order)

        def vals(line, picking):
            qty, uom = line.uom_id._adjust_uom_quantities(line.product_qty, line.product_id.uom_id)
            return line._prepare_stock_move_vals(picking, line._get_stock_move_price_unit(), qty, uom)
        kind, partner = order.picking_type_id, order.partner_id
        self._alb_draft_transfer(order, kind, partner.property_stock_supplier, kind.default_location_dest_id, partner, vals)

    def _alb_get_pickings(self, order):
        return order.order_line.move_ids.picking_id if self._alb_as_drafts() else super()._alb_get_pickings(order)

    def _alb_create_order(self):
        order = super()._alb_create_order()
        order.app_with_taxes = bool(self.line_ids.tax_ids)
        return order


class SupplyApiAdvance(models.AbstractModel):
    """Pre-deliveries and pre-receipts: the whole chain (order, transfer, invoice, payment) is made and reversed
    by ``advance_logistics_billing`` itself; here records are only read, filled in and handed over."""
    _inherit = 'supply.api'

    # ---- dashboard --------------------------------------------------------------------------
    def _dash_more(self, want, w):
        out = super()._dash_more(want, w)
        for section, kind in (('predelivery', 'delivery'), ('prereceipt', 'receipt')):
            if section in want:
                Doc = self.env[ADVANCE_KINDS[kind].model]
                rows = Doc._read_group([('state', '=', 'validated'), ('date', '>=', w['start']), ('date', '<=', w['today'])],
                                       [], ['__count', 'amount_total:sum'])
                count, amount = rows[0]
                out[section] = {'drafts': Doc.search_count([('state', '=', 'draft')]),
                                'validated': count, 'amount': round(amount or 0.0, 2)}
        return out

    # ---- helpers ----------------------------------------------------------------------------
    def _advance_kind(self, kind):
        if kind not in ADVANCE_KINDS:
            raise ApiError('validation_error', _("kind must be 'delivery' or 'receipt'."), 'kind')
        return ADVANCE_KINDS[kind]

    def _advance(self, kind, doc_id):
        k = self._advance_kind(kind)
        return k, self._get(k.model, doc_id)

    def _advance_reports(self, docs, k):
        rows = self.env['advance.reconciliation.report'].search([('kind', '=', k.kind), ('doc_id', 'in', docs.ids)])
        return {row.doc_id: row for row in rows}

    def _advance_allowed(self, doc):
        actions = {'draft': ['edit', 'validate', 'delete'], 'validated': ['cancel'], 'cancelled': ['draft']}[doc.state]
        matrix = {'edit': 'advance_edit', 'delete': 'advance_edit', 'validate': 'advance_validate',
                  'cancel': 'advance_cancel', 'draft': 'advance_cancel'}
        return [a for a in actions if self._role_allows(matrix[a])]

    def _advance_data(self, doc, k, report=None, detail=True):
        order = doc[k.order_field]
        data = {
            'id': doc.id, 'name': doc.name, 'kind': k.kind, 'state': doc.state,
            'partner': {'id': doc.partner_id.id, 'name': doc.partner_id.display_name},
            'date': fields.Date.to_string(doc.date), 'currency': doc.currency_id.name,
            'warehouse': {'id': doc.warehouse_id.id, 'name': doc.warehouse_id.name},
            'payment_mode': doc.payment_mode, 'payment_state': doc.payment_state,
            'amount_untaxed': doc.amount_untaxed, 'amount_total': doc.amount_total,
            'line_count': len(doc.line_ids), 'has_discrepancy': bool(report and report.has_discrepancy),
        }
        if not detail:
            return data
        data.update({
            'note': doc.note or '', 'with_taxes': bool(doc.line_ids.tax_ids),
            'payment_journal': {'id': doc.payment_journal_id.id, 'name': doc.payment_journal_id.name}
            if doc.payment_journal_id else None,
            'payment_amount': doc.payment_amount,
            'apply_promotions': k.kind == 'delivery' and doc.apply_promotions,
            'coupon_codes': k.kind == 'delivery' and doc.coupon_codes or '',
            'promo_amount': doc.promo_amount if k.kind == 'delivery' else 0,
            'order': {'id': order.id, 'name': order.name, 'state': order.state} if order else None,
            'lines': [{
                'id': l.id, 'product': self._product(l.product_id, l.uom_id, k.kind == 'receipt'), 'note': l.name or '',
                'quantity': l.qty, 'uom': l.uom_id.name, 'uom_id': l.uom_id.id, 'price_unit': l.price_unit,
                'discount': l.discount, 'taxes': l.tax_ids.mapped('name'),
                'subtotal': l.price_subtotal, 'total': l.price_total,
            } for l in doc.line_ids],
            'pickings': [{'id': p.id, 'name': p.name, 'state': p.state,
                          'kind': {'outgoing': 'delivery', 'incoming': 'receipt'}.get(p.picking_type_code, 'internal')}
                         for p in doc.picking_ids.sorted('id')],
            'invoices': [{'id': m.id, 'name': m.name or '', 'state': m.state, 'move_type': m.move_type,
                          'amount_total': m.amount_total, 'payment_state': m.payment_state}
                         for m in doc.invoice_ids.sorted('id')],
            'payments': [{'id': p.id, 'name': p.name or '', 'state': p.state, 'amount': p.amount,
                          'journal': p.journal_id.name} for p in doc.payment_ids.sorted('id')],
            'report': {f: report[f] for f in (
                'doc_qty', 'order_qty', 'doc_stock_qty', 'move_qty', 'done_qty', 'invoiced_qty',
                'doc_amount', 'promo_amount', 'order_amount', 'invoice_amount', 'paid_amount')}
            if report and doc.state == 'validated' else None,
            'allowed_actions': self._advance_allowed(doc),
        })
        return data

    def _advance_full(self, doc, k):
        self.env.flush_all()  # the comparison is an SQL query
        doc.invalidate_recordset()
        self.env['advance.reconciliation.report'].invalidate_model()
        return self._advance_data(doc, k, self._advance_reports(doc, k).get(doc.id))

    def _advance_header(self, k, values):
        """Check and convert the header values sent by the app."""
        vals = {}
        if 'partner_id' in values:
            vals['partner_id'] = self._get('res.partner', values['partner_id'], 'partner_id').id
        if 'warehouse_id' in values:
            vals['warehouse_id'] = self._get('stock.warehouse', values['warehouse_id'], 'warehouse_id').id
        if values.get('date'):
            try:
                vals['date'] = fields.Date.to_date(values['date'])
            except ValueError:
                raise ApiError('validation_error', _("The date is not valid."), 'date') from None
        mode = values.get('payment_mode') or 'deferred'
        if mode not in ('deferred', 'immediate'):
            raise ApiError('validation_error', _("Unknown payment mode."), 'payment_mode')
        vals.update(payment_mode=mode, payment_journal_id=False, note=values.get('note') or False)
        if mode == 'immediate':
            journal = self._get('account.journal', values.get('payment_journal_id'), 'payment_journal_id')
            if journal.type not in ('bank', 'cash', 'credit'):
                raise ApiError('validation_error', _("Choose a cash or bank journal."), 'payment_journal_id')
            vals['payment_journal_id'] = journal.id
            if 'payment_amount' in values:  # not sent by a user who may not see prices: left as it is
                vals['payment_amount'] = float(values['payment_amount'] or 0)
                if vals['payment_amount'] < 0:
                    raise ApiError('validation_error', _("The amount to pay cannot be negative."), 'payment_amount')
        else:
            vals['payment_amount'] = 0
        if k.kind == 'delivery':
            vals.update(apply_promotions=bool(values.get('apply_promotions', True)),
                        coupon_codes=(values.get('coupon_codes') or '').strip() or False)
        return vals

    def _advance_line_vals(self, item):
        allowed = {'id', 'product_id', 'quantity', 'uom_id', 'price_unit', 'discount'}
        unknown = set(item or {}) - allowed
        if unknown:
            raise ApiError('validation_error', _("Unknown line field: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        product = self._get('product.product', item.get('product_id'), 'product_id')
        qty = float(item.get('quantity') or 0)
        if float_compare(qty, 0, precision_digits=4) <= 0:
            raise ApiError('validation_error', _("The quantity must be greater than zero."), 'quantity')
        vals = {'product_id': product.id, 'qty': qty}
        if item.get('uom_id'):
            uom = self._get('uom.uom', item['uom_id'], 'uom_id')
            if not uom._has_common_reference(product.uom_id):
                raise ApiError('validation_error', _("%s cannot be counted in that unit.", product.display_name), 'uom_id')
            vals['uom_id'] = uom.id
        for name in ('price_unit', 'discount'):
            if item.get(name) is not None:
                vals[name] = float(item[name])
        return vals

    def _advance_set_lines(self, doc, k, lines, with_taxes, agreed):
        """Make the lines of the draft those sent: known ids are changed, others added, missing ones removed.
        ``agreed``: {line id: (unit, prices)} to keep where none is sent (the user may not see prices)."""
        if not lines:
            raise ApiError('validation_error', _("Add at least one item."), 'lines')
        parent = 'delivery_id' if k.kind == 'delivery' else 'receipt_id'
        Line, kept = self.env[k.line_model], self.env[k.line_model]
        for sequence, item in enumerate(lines, 1):
            vals = dict(self._advance_line_vals(item), sequence=sequence)
            line = doc.line_ids.filtered(lambda l: l.id == int(item.get('id') or 0))
            if line and line.product_id.id == vals['product_id']:
                uom_id, price = agreed.get(line.id, (None, {}))
                if vals.get('uom_id', uom_id) == uom_id:
                    vals = {**price, **vals}
                line.write(vals)
            else:
                line = Line.create(dict(vals, **{parent: doc.id}))
            # a new unit or quantity recomputes the price: keep the one sent
            for name in ('price_unit', 'discount'):
                if name in vals and line[name] != vals[name]:
                    line[name] = vals[name]
            source = line._alb_sale_line() if k.kind == 'delivery' else line._alb_purchase_line()
            line.tax_ids = source.tax_ids if with_taxes else False
            kept |= line
        (doc.line_ids - kept).unlink()

    def _advance_log(self, doc, text):
        actor = self._actor()
        if actor:
            doc.message_post(body=_("%(action)s by %(user)s in the app.", action=text, user=actor.name))

    # ---- reading ----------------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def advance_options(self, kind):
        k = self._advance_kind(kind)
        company = self.env.company
        prefix = 'alb_%s_' % k.kind
        default = company[prefix + 'payment_journal_id']
        return {
            'warehouses': [{'id': w.id, 'name': w.name, 'code': w.code}
                           for w in self.env['stock.warehouse'].search([('company_id', '=', company.id)])],
            'journals': [{'id': j.id, 'name': j.name, 'type': j.type} for j in self.env['account.journal'].search(
                [('type', 'in', ('cash', 'bank', 'credit')), ('company_id', '=', company.id)])],
            'default_journal_id': default.id or None,
            'picking_mode': company[prefix + 'picking_mode'], 'invoice_mode': company[prefix + 'invoice_mode'],
            'stock_policy': company.alb_delivery_stock_policy if k.kind == 'delivery' else None,
            'promotions': k.kind == 'delivery' and 'loyalty.program' in self.env,
        }

    @api.model
    @api.readonly
    @endpoint()
    def advance_search(self, kind, query=None, state=None, discrepancy=False, offset=0, limit=50, date_from=None,
                       date_to=None, sort=None):
        k = self._advance_kind(kind)
        domain = self._search_period('date', date_from, date_to, is_date=True)
        if state:
            domain &= Domain('state', 'in', state if isinstance(state, list) else [state])
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('partner_id.name', 'ilike', query)
                       | Domain('%s.name' % k.order_field, 'ilike', query) | Domain('line_ids.product_id.name', 'ilike', query))
        if discrepancy:
            rows = self.env['advance.reconciliation.report'].search(
                [('kind', '=', k.kind), ('has_discrepancy', '=', True)])
            domain &= Domain('id', 'in', rows.mapped('doc_id'))
        Doc = self.env[k.model]
        offset, limit = int(offset or 0), max(1, min(int(limit or 50), 200))
        docs = Doc.search(domain, offset=offset, limit=limit, order=self._search_sort(sort, 'date', 'amount_total'))
        reports = self._advance_reports(docs, k)
        return {'_page': {'data': [self._advance_data(d, k, reports.get(d.id), detail=False) for d in docs],
                          'total': Doc.search_count(domain), 'offset': offset, 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def advance_read(self, kind, id):
        k, doc = self._advance(kind, id)
        return self._advance_data(doc, k, self._advance_reports(doc, k).get(doc.id))

    # ---- writing -----------------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def advance_save(self, kind, values, lines, id=None, with_taxes=False):
        """Create a draft, or replace the content of the draft ``id``."""
        k = self._advance_kind(kind)
        self._require('advance_edit')
        for name in ('partner_id', 'warehouse_id'):
            if not values.get(name):
                raise ApiError('validation_error', _("Choose the partner and the warehouse."), name)
        vals, agreed = self._advance_header(k, values), {}
        if id:
            doc = self._get(k.model, id)
            if doc.state != 'draft':
                raise ApiError('user_error', _("Only a draft can be changed."))
            if doc.partner_id.id == vals['partner_id']:  # read first: writing the header may price the lines again
                agreed = {l.id: (l.uom_id.id, {'price_unit': l.price_unit, 'discount': l.discount}) for l in doc.line_ids}
            doc.write(vals)
        else:
            doc = self.env[k.model].create(vals)
            self._advance_log(doc, _("Created"))
        self._advance_set_lines(doc, k, lines, with_taxes, agreed)
        return self._advance_full(doc, k)

    ADVANCE_ACTIONS = {
        'validate': ('draft', 'advance_validate'), 'cancel': ('validated', 'advance_cancel'),
        'draft': ('cancelled', 'advance_cancel'), 'delete': ('draft', 'advance_edit'),
    }

    @api.model
    @endpoint(write=True)
    def advance_action(self, kind, id, action, approve=True):
        """``approve=False``: validating moves the goods, and the order and the invoice are left as drafts."""
        k, doc = self._advance(kind, id)
        if action not in self.ADVANCE_ACTIONS:
            raise ApiError('validation_error', _("Unknown action: %s", action), 'action')
        state, right = self.ADVANCE_ACTIONS[action]
        self._require(right)
        if doc.state != state:
            raise ApiError('user_error', _("This is no longer possible: the document has changed. Reload the page."))
        if action == 'delete':
            doc.unlink()
            return {'id': int(id), 'deleted': True}
        if action == 'validate':
            doc.with_context(supply_draft_documents=not approve).action_validate()
            self._advance_log(doc, _("Validated") if approve else _("Goods moved, documents left as drafts"))
        elif action == 'cancel':
            doc.action_cancel()
            self._advance_log(doc, _("Cancelled"))
        else:
            doc.action_draft()
        return self._advance_full(doc, k)

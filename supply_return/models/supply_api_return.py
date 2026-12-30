from odoo import _, api, Command, fields, models
from odoo.fields import Domain
from odoo.tools import float_compare

from odoo.addons.supply_api.controllers.main import PRINT_KINDS
from odoo.addons.supply_api.models.supply_api import ApiError, endpoint, ROLE_MATRIX
from odoo.addons.supply_order.models.unit_tools import to_whole_units

ROLE_MATRIX.update({
    'return_edit': {'sales', 'warehouse', 'accountant', 'manager'},
    'return_validate': {'accountant', 'manager'},
    'return_cancel': {'manager'},
})
PRINT_KINDS.update({
    'goods_return': ('supply.return', 'supply_return.report_supply_return'),
    'goods_return_plain': ('supply.return', 'supply_return.report_supply_return_plain'),  # no prices
})


class SupplyApiReturn(models.AbstractModel):
    """Sales and purchase returns made on their own, from an invoice or without one."""
    _inherit = 'supply.api'

    # ---- dashboard --------------------------------------------------------------------------
    def _dash_more(self, want, w):
        out = super()._dash_more(want, w)
        for section, kind in (('salesreturn', 'sale'), ('purchasereturn', 'purchase')):
            if section in want:
                out[section] = {'drafts': self.env['supply.return'].search_count(
                    [('kind', '=', kind), ('state', '=', 'draft')])}
        return out

    # ---- helpers ----------------------------------------------------------------------------
    def _return_kind(self, kind):
        if kind not in ('sale', 'purchase'):
            raise ApiError('validation_error', _("kind must be 'sale' or 'purchase'."), 'kind')
        return kind

    def _return_doc(self, kind, doc_id):
        doc = self._get('supply.return', doc_id)
        if doc.kind != self._return_kind(kind):
            raise ApiError('not_found', _("The record no longer exists."), 'id')
        return doc

    def _return_invoice(self, kind, invoice_id):
        invoice = self._get('account.move', invoice_id, 'invoice_id')
        if invoice.move_type != ('out_invoice' if self._return_kind(kind) == 'sale' else 'in_invoice') \
                or invoice.state != 'posted':
            raise ApiError('validation_error', _("Choose a posted invoice."), 'invoice_id')
        return invoice

    def _return_allowed(self, doc):
        actions = {'draft': ['edit', 'validate', 'delete'], 'validated': ['cancel'], 'cancelled': []}[doc.state]
        right = {'edit': 'return_edit', 'delete': 'return_edit', 'validate': 'return_validate', 'cancel': 'return_cancel'}
        return [a for a in actions if self._role_allows(right[a])]

    def _return_data(self, doc, detail=True):
        data = {
            'id': doc.id, 'name': doc.name, 'kind': doc.kind, 'state': doc.state,
            'partner': {'id': doc.partner_id.id, 'name': doc.partner_id.display_name},
            'date': fields.Date.to_string(doc.date), 'currency': doc.currency_id.name, 'reason': doc.reason or '',
            'warehouse': self._warehouse_data(doc.warehouse_id),
            'invoice': {'id': doc.invoice_id.id, 'name': doc.invoice_id.name} if doc.invoice_id else None,
            'amount_discount': doc.amount_discount, 'amount_untaxed': doc.amount_untaxed, 'amount_tax': doc.amount_tax, 'amount_total': doc.amount_total,
            'line_count': len(doc.line_ids), 'created_by': doc.created_ext_user_id.name or doc.create_uid.name or '',
        }
        if detail:
            left = doc._returnable(doc.invoice_id) if doc.invoice_id and doc.state == 'draft' else {}
            data.update({
                'with_taxes': bool(doc.line_ids.tax_ids),
                'lines': [self._return_line(l, left) for l in doc.line_ids],
                'pickings': [{'id': p.id, 'name': p.name, 'state': p.state,
                              'kind': {'outgoing': 'delivery', 'incoming': 'receipt'}.get(p.picking_type_code, 'internal')}
                             for p in doc.picking_ids.sorted('id')],
                'credit_notes': [{'id': m.id, 'name': m.name or '', 'state': m.state, 'amount_total': m.amount_total}
                                 for m in doc.credit_note_ids.sorted('id')],
                'allowed_actions': self._return_allowed(doc),
            })
        return data

    def _return_line(self, line, left):
        source = line.invoice_line_id
        returnable = self._return_base(source, left[source]) if source in left else None
        return {
            'id': line.id, 'invoice_line_id': source.id or None,
            'product': self._product(line.product_id, line.uom_id, line.return_id.kind == 'purchase'),
            'quantity': line.quantity, 'qty_damaged': line.qty_damaged, 'uom': line.uom_id.name, 'uom_id': line.uom_id.id,
            'price_unit': line.price_unit, 'discount': line.discount, 'taxes': line.tax_ids.mapped('name'),
            'lot_name': line.lot_name or '', 'subtotal': line.price_subtotal, 'total': line.price_total,
            'invoiced': source.quantity if source else None, 'returnable': returnable,
        }

    @staticmethod
    def _return_base(line, qty):
        """A quantity of an invoice line, in the item's own unit."""
        return to_whole_units(line.product_uom_id, qty, line.product_id.uom_id)

    # ---- reading ----------------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def return_options(self):
        return {'warehouses': [{'id': w.id, 'name': w.name, 'code': w.code} for w in self.env['stock.warehouse'].search(
            [('company_id', '=', self.env.company.id)])]}

    @api.model
    @api.readonly
    @endpoint()
    def return_search(self, kind, query=None, state=None, offset=0, limit=50, date_from=None, date_to=None, sort=None):
        domain = Domain('kind', '=', self._return_kind(kind)) & self._search_period('date', date_from, date_to, is_date=True)
        if state:
            domain &= Domain('state', 'in', state if isinstance(state, list) else [state])
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('partner_id.name', 'ilike', query)
                       | Domain('invoice_id.name', 'ilike', query) | Domain('reason', 'ilike', query)
                       | Domain('line_ids.product_id.name', 'ilike', query))
        Return = self.env['supply.return']
        offset, limit = int(offset or 0), max(1, min(int(limit or 50), 200))
        docs = Return.search(domain, offset=offset, limit=limit, order=self._search_sort(sort, 'date', 'amount_total'))
        return {'_page': {'data': [self._return_data(d, detail=False) for d in docs],
                          'total': Return.search_count(domain), 'offset': offset, 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def return_read(self, kind, id):
        return self._return_data(self._return_doc(kind, id))

    @api.model
    @api.readonly
    @endpoint()
    def return_invoices(self, kind, partner_id, query=None, limit=30):
        """The posted invoices of a partner, latest first; ``query``: a number, or an item (name, code, barcode)."""
        partner = self._get('res.partner', partner_id, 'partner_id').commercial_partner_id
        domain = (Domain('move_type', '=', 'out_invoice' if self._return_kind(kind) == 'sale' else 'in_invoice')
                  & Domain('state', '=', 'posted') & Domain('commercial_partner_id', '=', partner.id))
        if query:
            found = self.env['product.product'].with_context(active_test=False).search(
                Domain('name', 'ilike', query) | Domain('default_code', 'ilike', query) | Domain('barcode', '=', query), limit=200)
            domain &= (Domain('name', 'ilike', query) | Domain('ref', 'ilike', query)
                       | Domain('invoice_line_ids.product_id', 'in', found.ids))
        moves = self.env['account.move'].search(domain, limit=max(1, min(int(limit or 30), 100)), order='invoice_date desc, id desc')
        return [{'id': m.id, 'name': m.name, 'ref': m.ref or '', 'date': fields.Date.to_string(m.invoice_date),
                 'amount_total': m.amount_total, 'currency': m.currency_id.name,
                 'items': len(m.invoice_line_ids.filtered(lambda l: l.display_type == 'product'))} for m in moves]

    @api.model
    @api.readonly
    @endpoint()
    def return_invoice(self, kind, invoice_id):
        """An invoice as the start of a return: its goods, their prices, and what is left of each
        (``returnable``: in the item's own unit)."""
        invoice = self._return_invoice(kind, invoice_id)
        left = self.env['supply.return']._returnable(invoice)
        discounts, base = self.env['supply.return']._invoice_discounts(invoice)
        return {
            'discount_rate': -sum(discounts.mapped('price_subtotal')) / base if base else 0.0,
            'id': invoice.id, 'name': invoice.name, 'date': fields.Date.to_string(invoice.invoice_date),
            'currency': invoice.currency_id.name,
            'partner': {'id': invoice.partner_id.id, 'name': invoice.partner_id.display_name},
            'warehouse': self._warehouse_data(self._return_warehouse(invoice)),
            'lines': [{
                'invoice_line_id': line.id, 'product': self._product(line.product_id, line.product_uom_id, kind == 'purchase'),
                'quantity': line.quantity, 'returnable': self._return_base(line, qty), 'uom': line.product_uom_id.name, 'uom_id': line.product_uom_id.id,
                'price_unit': line.price_unit, 'discount': line.discount, 'taxes': line.tax_ids.mapped('name'),
            } for line, qty in left.items()],
        }

    def _return_warehouse(self, invoice):
        """The warehouse the goods of an invoice left from or came to."""
        lines = invoice.invoice_line_ids
        moves = (lines.supply_line_id.move_ids | lines.sale_line_ids.move_ids | lines.purchase_line_id.move_ids).filtered(
            lambda m: m.state == 'done')
        found = moves.picking_type_id.warehouse_id
        return found if len(found) == 1 else self.env['stock.warehouse']

    # ---- writing -----------------------------------------------------------------------------
    def _return_header(self, kind, values):
        unknown = set(values or {}) - {'partner_id', 'warehouse_id', 'invoice_id', 'date', 'reason'}
        if unknown:
            raise ApiError('validation_error', _("Unknown field: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        reason = (values.get('reason') or '').strip()
        if not reason:
            raise ApiError('validation_error', _("Write the reason of the return."), 'reason')
        vals = {'kind': self._return_kind(kind), 'reason': reason, 'invoice_id': False,
                'warehouse_id': self._warehouse(values.get('warehouse_id')).id}
        if values.get('date'):
            try:
                vals['date'] = fields.Date.to_date(values['date'])
            except ValueError:
                raise ApiError('validation_error', _("The date is not valid."), 'date') from None
        if values.get('invoice_id'):
            invoice = self._return_invoice(kind, values['invoice_id'])
            vals.update(invoice_id=invoice.id, partner_id=invoice.partner_id.id)
        elif values.get('partner_id'):
            vals['partner_id'] = self._get('res.partner', values['partner_id'], 'partner_id').id
        else:
            raise ApiError('validation_error', _("Choose the partner."), 'partner_id')
        return vals

    def _return_line_vals(self, doc, item, with_taxes, agreed):
        """``agreed``: the line of the draft it replaces; its price stays where none is sent (hidden from the user)."""
        unknown = set(item or {}) - {'id', 'invoice_line_id', 'product_id', 'quantity', 'qty_damaged', 'uom_id',
                                     'price_unit', 'discount', 'lot_name'}
        if unknown:
            raise ApiError('validation_error', _("Unknown line field: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        source = self.env['account.move.line']
        if doc.invoice_id:
            source = doc.invoice_id.invoice_line_ids.filtered(lambda l: l.id == int(item.get('invoice_line_id') or 0))
            if not source:
                raise ApiError('validation_error', _("This item is not on the invoice."), 'invoice_line_id')
        product = source.product_id or self._get('product.product', item.get('product_id'), 'product_id')
        if product.type != 'consu':
            raise ApiError('validation_error', _("%s is a service: it cannot be returned.", product.display_name), 'product_id')
        qty, damaged = float(item.get('quantity') or 0), float(item.get('qty_damaged') or 0)
        if float_compare(qty, 0, precision_digits=4) <= 0:
            raise ApiError('validation_error', _("The quantity must be greater than zero."), 'quantity')
        self._return_check_damaged(doc, product, qty, damaged)
        uom = source.product_uom_id or product.uom_id
        if item.get('uom_id'):
            uom = self._get('uom.uom', item['uom_id'], 'uom_id')
            if not uom._has_common_reference(product.uom_id):
                raise ApiError('validation_error', _("%s cannot be counted in that unit.", product.display_name), 'uom_id')
        vals = {'product_id': product.id, 'uom_id': uom.id, 'quantity': qty, 'qty_damaged': damaged,
                'lot_name': (item.get('lot_name') or '').strip() or False}
        if source:
            return dict(vals, **doc._invoice_line_vals(source, uom))
        if item.get('price_unit') is not None:
            vals.update(price_unit=float(item['price_unit']), discount=float(item.get('discount') or 0))
            if vals['price_unit'] < 0 or not 0 <= vals['discount'] <= 100:
                raise ApiError('validation_error', _("The price or the discount is not valid."), 'price_unit')
        elif agreed and agreed['product_id'] == product.id and agreed['uom_id'] == uom.id:
            vals.update(price_unit=agreed['price_unit'], discount=agreed['discount'])
        else:
            vals.update(self._quote(product, uom, qty, doc.partner_id, doc.kind))
        taxes = self.env['account.tax']
        if with_taxes:
            taxes = product.taxes_id if doc.kind == 'sale' else product.supplier_taxes_id
            taxes = taxes.filtered(lambda t: t.company_id in doc.company_id.parent_ids)
            position = self.env['account.fiscal.position'].with_company(doc.company_id)._get_fiscal_position(doc.partner_id)
            taxes = position.map_tax(taxes)
        vals['tax_ids'] = [Command.set(taxes.ids)]
        return vals

    def _return_check_damaged(self, doc, product, qty, damaged):
        if damaged and doc.kind != 'sale':
            raise ApiError('validation_error', _("Only goods a customer gives back are marked as damaged."), 'qty_damaged')
        if damaged < 0 or float_compare(damaged, qty, precision_digits=4) > 0:
            raise ApiError('validation_error', _("%s: the damaged quantity cannot be more than the returned one.",
                                                 product.display_name), 'qty_damaged')

    def _return_log(self, doc, text):
        actor = self._actor()
        if actor:
            doc.message_post(body=_("%(action)s by %(user)s in the app.", action=text, user=actor.name))

    @api.model
    @endpoint(write=True)
    def return_save(self, kind, values, lines, id=None, with_taxes=False):
        """Create a draft, or replace the content of the draft ``id``."""
        self._require('return_edit')
        vals, agreed = self._return_header(kind, values), {}
        if not lines:
            raise ApiError('validation_error', _("Add at least one item."), 'lines')
        if id:
            doc = self._return_doc(kind, id)
            if doc.state != 'draft':
                raise ApiError('user_error', _("Only a draft can be changed."))
            if doc.partner_id.id == vals['partner_id']:
                agreed = {l.id: {'product_id': l.product_id.id, 'uom_id': l.uom_id.id, 'price_unit': l.price_unit,
                                 'discount': l.discount} for l in doc.line_ids}
            doc.line_ids.unlink()
            doc.write(vals)
        else:
            doc = self.env['supply.return'].create(vals)
            self._return_log(doc, _("Created"))
        doc.line_ids = [Command.create(dict(
            self._return_line_vals(doc, item, with_taxes, agreed.get(int(item.get('id') or 0))), sequence=n,
        )) for n, item in enumerate(lines, 1)]
        if doc.invoice_id:
            doc._check_invoice()
        return self._return_data(doc)

    RETURN_ACTIONS = {'validate': ('draft', 'return_validate'), 'cancel': ('validated', 'return_cancel'),
                      'delete': ('draft', 'return_edit')}

    @api.model
    @endpoint(write=True)
    def return_action(self, kind, id, action, damaged=None, approve=True):
        """``damaged``: {line id: quantity}, what the person validating found damaged (sales returns).
        ``approve=False``: validating moves the goods, and the credit note is left as a draft."""
        doc = self._return_doc(kind, id)
        if action not in self.RETURN_ACTIONS:
            raise ApiError('validation_error', _("Unknown action: %s", action), 'action')
        state, right = self.RETURN_ACTIONS[action]
        self._require(right)
        if doc.state != state:
            raise ApiError('user_error', _("This is no longer possible: the document has changed. Reload the page."))
        if action == 'delete':
            doc.unlink()
            return {'id': int(id), 'deleted': True}
        if action == 'validate':
            for line in doc.line_ids:
                qty = (damaged or {}).get(str(line.id), (damaged or {}).get(line.id))
                if qty is not None and float(qty) != line.qty_damaged:
                    self._return_check_damaged(doc, line.product_id, line.quantity, float(qty))
                    line.qty_damaged = float(qty)
            doc.with_context(supply_draft_documents=not approve).action_validate()
            self._return_log(doc, _("Validated") if approve else _("Goods moved, credit note left as a draft"))
        else:
            doc.action_cancel()
            self._return_log(doc, _("Cancelled"))
        return self._return_data(doc)

    # ---- drafts waiting for approval -----------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def pending_documents(self, offset=0, limit=50):
        """Goods already moved whose order, invoice or credit note is still a draft (or whose payment asked for
        was not recorded), oldest first."""
        limit = max(1, min(int(limit or 50), 200))
        offset = max(0, int(offset or 0))
        rows = []
        for kind, model, field, states in (('delivery', 'advance.delivery', 'sale_order_id', ('draft', 'sent')),
                                           ('receipt', 'advance.receipt', 'purchase_order_id', ('draft', 'sent', 'to approve'))):
            docs = self.env[model].search([
                ('state', '=', 'validated'), '|', '|', ('invoice_ids.state', '=', 'draft'), (field + '.state', 'in', states),
                '&', '&', ('payment_mode', '=', 'immediate'), ('payment_ids', '=', False), ('payment_state', '!=', 'paid')])
            for doc in docs:
                order = doc[field]
                rows.append(self._pending_row(
                    doc, kind, 'sale' if kind == 'delivery' else 'purchase', order.filtered(lambda o: o.state in states),
                    doc.invoice_ids.filtered(lambda m: m.state == 'draft'),
                    doc.payment_mode == 'immediate' and not doc.payment_ids))
        for doc in self.env['supply.return'].search([('state', '=', 'validated'), ('credit_note_ids.state', '=', 'draft')]):
            rows.append(self._pending_row(doc, '%s_return' % doc.kind, doc.kind, None,
                                          doc.credit_note_ids.filtered(lambda m: m.state == 'draft'), False))
        rows.sort(key=lambda r: (r['date'], r['id']))
        return {'_page': {'data': rows[offset:offset + limit], 'total': len(rows), 'offset': offset, 'limit': limit}}

    def _pending_row(self, doc, kind, side, order, moves, unpaid):
        return {
            'id': doc.id, 'kind': kind, 'side': side, 'name': doc.name, 'date': fields.Date.to_string(doc.date),
            'partner': {'id': doc.partner_id.id, 'name': doc.partner_id.display_name},
            'order': {'id': order.id, 'name': order.name} if order else None,
            'invoices': [{'id': m.id, 'name': m.name or ''} for m in moves],
            'payment_missing': bool(unpaid), 'amount_total': doc.amount_total, 'currency': doc.currency_id.name,
        }

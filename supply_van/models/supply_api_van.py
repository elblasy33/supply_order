from datetime import datetime, timedelta

from odoo import _, api, fields, models
from odoo.fields import Domain
from odoo.tools import float_compare

from odoo.addons.supply_api.models.supply_api import ApiError, endpoint, ROLE_MATRIX
from odoo.addons.supply_api.models.supply_api_trade import KINDS

# The app decides who is a salesman (its own permissions); a van's user only ever works on that van.
ROLE_MATRIX.update({
    'van_work': {'sales', 'manager'},
    'van_manage': {'manager'},
})
VISIT_RESULTS = ('no_need', 'closed', 'later', 'other')
SALE = KINDS['sale']


class SupplyApiVan(models.AbstractModel):
    _inherit = 'supply.api'

    OPTIONAL = ('supply_cash', 'supply_advance', 'supply_van')

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------
    def _my_van(self, van_id=None):
        """The van of the acting app user. A normal Odoo user (no app user) says which."""
        self._require('van_work')
        actor = self._actor()
        if not actor and van_id:
            return self._get('supply.van', van_id, 'van_id')
        van = self.env['supply.van'].search(
            [('ext_user_id', '=', actor.id), ('company_id', '=', self.env.company.id)], limit=1) if actor else None
        if not van:
            raise ApiError('not_found', _("No van is assigned to you yet; ask the manager."), 'van_id')
        return van

    def _van_moment(self, done_at):
        """When it really happened, by the phone's clock (it may be sent hours later); never in the future."""
        now = fields.Datetime.now()
        if not done_at:
            return now
        try:
            moment = datetime.strptime(str(done_at)[:19].replace(' ', 'T'), '%Y-%m-%dT%H:%M:%S')
        except ValueError:
            raise ApiError('validation_error', _("Unreadable date."), 'done_at')
        return now if moment > now or moment < now - timedelta(days=45) else moment

    def _van_day(self, moment):
        return fields.Datetime.context_timestamp(self, moment).date()

    def _van_done(self, van, key):
        """The visit already recorded for this key, if any."""
        if not key:
            raise ApiError('validation_error', _("The operation has no key."), 'key')
        visit = self.env['supply.van.visit'].search([('client_key', '=', key)], limit=1)
        if visit and visit.van_id != van:
            raise ApiError('validation_error', _("This key was used by another van."), 'key')
        return visit

    def _van_customer(self, partner_id):
        return self._get('res.partner', partner_id, 'partner_id')

    def _van_record(self, van, partner, result, moment, key, note=None, **vals):
        return self.env['supply.van.visit'].create(dict(
            vals, van_id=van.id, ext_user_id=self._actor().id, partner_id=partner.id, result=result, date=moment,
            day=self._van_day(moment), client_key=key, note=(note or '').strip()[:500] or False))

    def _van_visit_data(self, visit):
        return {
            'id': visit.id, 'key': visit.client_key or '', 'date': self._iso(visit.date), 'result': visit.result,
            'partner': {'id': visit.partner_id.id, 'name': visit.partner_id.name}, 'note': visit.note or '',
            'sale': {'id': visit.sale_id.id, 'name': visit.sale_id.name} if visit.sale_id else None,
            'invoice': {'id': visit.invoice_id.id, 'name': visit.invoice_id.name or ''} if visit.invoice_id else None,
            'payment': {'id': visit.payment_id.id, 'name': visit.payment_id.name or ''} if visit.payment_id else None,
            'amount_sale': visit.amount_sale, 'amount_paid': visit.amount_paid, 'notice': visit.notice or '',
        }

    def _van_receive(self, van, partner, amount, day, ref, invoices):
        """Cash into the van's box, matched to ``invoices`` as far as they go; the rest stays on the customer's account
        (the money is already in the salesman's hand: it is never refused)."""
        partner = partner.commercial_partner_id
        lines = invoices.line_ids.filtered(lambda l: l.account_id.account_type == 'asset_receivable' and not l.reconciled)
        account = lines.account_id[:1] or partner.property_account_receivable_id
        pay = self._cash_payment(van.journal_id, 'inbound', day, ref, partner, 'customer', amount, 'receipt', account)
        lines = lines.filtered(lambda l: l.account_id == account).sorted('date_maturity')
        if lines:
            (lines | pay.move_id.line_ids.filtered(lambda l: l.account_id == account)).reconcile()
        return pay

    def _van_deliver(self, order):
        """The goods are already with the customer: Odoo's stock follows, below zero if it was behind. Only an item
        followed by lots waits for the warehouse when Odoo does not know which lot left."""
        notes = []
        for picking in order.picking_ids.filtered(lambda p: p.state not in ('done', 'cancel')).sorted('id'):
            if picking.state in ('confirmed', 'waiting', 'assigned'):
                picking.action_assign()
            for move in picking.move_ids.filtered(lambda m: m.state not in ('done', 'cancel') and not m.product_id.tracking):
                if float_compare(move.quantity, move.product_uom_qty, precision_digits=4) < 0:
                    move.quantity = move.product_uom_qty
            reason = self.env['supply.order']._auto_validate(picking)
            if reason:
                notes.append(_("%(picking)s was left for the warehouse: %(reason)s", picking=picking.name, reason=reason))
        return ' '.join(notes)

    # ------------------------------------------------------------------
    # everything the phone needs for the day, in one answer
    # ------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def van_pack(self, van_id=None):
        van = self._my_van(van_id)
        company = van.company_id
        Partner = self.env['res.partner']
        stops = van.stop_ids.filtered(lambda s: s.partner_id.active)
        customers = stops.partner_id | Partner.search(
            [('parent_id', '=', False), ('customer_rank', '>', 0), ('company_id', 'in', (False, company.id))],
            limit=5000, order='name')
        accounts = self._partner_account(customers.commercial_partner_id, 'customer')
        products = self.env['product.product'].search(
            [('type', '=', 'consu'), ('sale_ok', '=', True)], limit=5000, order='name, id')
        held = {p.id: (q, r) for p, q, r in self.env['stock.quant']._read_group(
            [('location_id.warehouse_id', '=', van.warehouse_id.id), ('location_id.usage', '=', 'internal'),
             ('product_id', 'in', products.ids)], ['product_id'], ['quantity:sum', 'reserved_quantity:sum'])}
        base = self.env['product.pricelist']
        pricelists = customers.property_product_pricelist
        currency = company.currency_id
        prices = lambda pl: {pid: p for pid, (p, _rule) in pl._compute_price_rule(products, 1.0, currency=currency).items()}
        plain = prices(base)
        special = {}
        for pl in pricelists:  # only what differs from the plain price travels
            own = {pid: p for pid, p in prices(pl).items() if currency.compare_amounts(p, plain[pid])}
            if own:
                special[pl.id] = own
        today = self._van_day(fields.Datetime.now())
        invoices = self.env['account.move'].search(
            [('move_type', '=', 'out_invoice'), ('state', '=', 'posted'), ('amount_residual', '>', 0),
             ('company_id', '=', company.id), ('currency_id', '=', currency.id),
             ('commercial_partner_id', 'in', customers.commercial_partner_id.ids)],
            limit=5000, order='invoice_date_due, id')
        waiting = self.env['supply.van.close'].search([('van_id', '=', van.id), ('state', '=', 'submitted')], limit=1)
        return {
            'van': {'id': van.id, 'name': van.name, 'warehouse': self._warehouse_data(van.warehouse_id)},
            'made_at': self._iso(fields.Datetime.now()), 'day': str(today), 'currency': currency.name,
            'customers': [dict(
                id=c.id, name=c.name, phone=c.phone or '', address=self._address(c),
                pricelist=c.property_product_pricelist.id if c.property_product_pricelist.id in special else None,
                credit_limit=self._credit_limit(c), **accounts[c.commercial_partner_id.id]) for c in customers],
            'products': [{
                **self._product(p), 'price': plain[p.id],
                'on_hand': held.get(p.id, (0.0, 0.0))[0], 'free': held.get(p.id, (0.0, 0.0))[0] - held.get(p.id, (0.0, 0.0))[1],
            } for p in products],
            'prices': special,
            'invoices': [{'id': m.id, 'name': m.name, 'partner_id': m.commercial_partner_id.id, 'date': str(m.invoice_date),
                          'due': str(m.invoice_date_due or m.invoice_date), 'residual': m.amount_residual} for m in invoices],
            'route': [{'partner_id': s.partner_id.id, 'days': s.days or ''} for s in stops],
            'today': [self._van_visit_data(v) for v in van.env['supply.van.visit'].search(
                [('van_id', '=', van.id), ('day', '=', today)])],
            'cash': self._cash_balance(van.journal_id),
            'closing': self._van_close_data(waiting, detail=False) if waiting else None,
        }

    # ------------------------------------------------------------------
    # what a salesman does; each may arrive late, and more than once
    # ------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def van_sale(self, key, partner_id, lines, paid=0, done_at=None, note=None, van_id=None):
        """A sale handed over on the spot: order, delivery from the van, posted invoice, and the cash received."""
        van = self._my_van(van_id)
        done = self._van_done(van, key)
        if done:
            return self._van_visit_data(done)
        partner = self._van_customer(partner_id)
        paid = float(paid or 0)
        if paid < 0:
            raise ApiError('validation_error', _("The amount must be greater than zero."), 'paid')
        moment = self._van_moment(done_at)
        order = self.env['sale.order'].browse(self.trade_create.__wrapped__(
            self, 'sale', partner.id, lines, warehouse_id=van.warehouse_id.id, note=note)['id'])
        result = order.action_confirm()
        if isinstance(result, dict) and result.get('res_model'):
            raise ApiError('user_error', _("Odoo asked for an extra confirmation on this order; complete it in Odoo."))
        order.date_order = moment
        notice = self._van_deliver(order)
        invoices = self.env['account.move']
        if order.invoice_status == 'to invoice':
            invoices = self._trade_invoice(order, SALE)
            invoices.invoice_date = self._van_day(moment)
            self.env['supply.order']._post_invoices(invoices)
        if notice:
            order.message_post(body=notice)
        pay = self._van_receive(van, partner, van.company_id.currency_id.round(paid), self._van_day(moment), order.name,
                                invoices) if paid else self.env['account.payment']
        return self._van_visit_data(self._van_record(
            van, partner, 'sale', moment, key, note, sale_id=order.id, invoice_id=invoices[:1].id, payment_id=pay.id,
            amount_sale=order.amount_total, amount_paid=pay.amount, notice=notice or False))

    @api.model
    @endpoint(write=True)
    def van_collect(self, key, partner_id, amount, invoice_id=None, ref=None, done_at=None, note=None, van_id=None):
        """Cash from a customer into the van's box: matched to ``invoice_id``, or left on the account."""
        van = self._my_van(van_id)
        done = self._van_done(van, key)
        if done:
            return self._van_visit_data(done)
        partner = self._van_customer(partner_id)
        amount = van.company_id.currency_id.round(self._cash_amount(amount))
        moment = self._van_moment(done_at)
        invoice = self.env['account.move']
        if invoice_id:
            invoice = self._get('account.move', invoice_id, 'invoice_id')
            if invoice.commercial_partner_id != partner.commercial_partner_id or invoice.move_type != 'out_invoice':
                raise ApiError('validation_error', _("This invoice belongs to another customer."), 'invoice_id')
            invoice.lock_for_update()
            invoice.invalidate_recordset()
        # paid or cancelled at the office meanwhile: the money stays on the customer's account
        matched = invoice.filtered(lambda m: m.state == 'posted' and m.amount_residual > 0)
        pay = self._van_receive(van, partner, amount, self._van_day(moment), ref or invoice.name or None, matched)
        notice = _("%s was already settled: the amount is on the customer's account.", invoice.name) if invoice and not matched else False
        return self._van_visit_data(self._van_record(
            van, partner, 'collect', moment, key, note, invoice_id=matched.id, payment_id=pay.id, amount_paid=pay.amount,
            notice=notice))

    @api.model
    @endpoint(write=True)
    def van_visit(self, key, partner_id, result, note=None, done_at=None, van_id=None):
        """A visit that ended without a sale or a collection, and why."""
        van = self._my_van(van_id)
        done = self._van_done(van, key)
        if done:
            return self._van_visit_data(done)
        if result not in VISIT_RESULTS:
            raise ApiError('validation_error', _("Unknown result: %s", result), 'result')
        return self._van_visit_data(self._van_record(
            van, self._van_customer(partner_id), result, self._van_moment(done_at), key, note))

    # ------------------------------------------------------------------
    # end of the day
    # ------------------------------------------------------------------
    def _van_close_data(self, close, detail=True):
        data = {
            'id': close.id, 'van': {'id': close.van_id.id, 'name': close.van_id.name}, 'state': close.state,
            'user': close.ext_user_id.name or '', 'date': self._iso(close.date), 'expected_cash': close.expected_cash,
            'counted_cash': close.counted_cash, 'cash_difference': close.cash_difference, 'note': close.note or '',
            'sale_count': close.sale_count, 'sale_total': close.sale_total, 'collected_total': close.collected_total,
            'visit_count': close.visit_count, 'stock_differences': len(close.line_ids.filtered('difference')),
            'payment': {'id': close.payment_id.id, 'name': close.payment_id.name or ''} if close.payment_id else None,
            'accepted_by': close.accepted_ext_user_id.name or '',
        }
        if detail:
            data['lines'] = [{'product': {'id': l.product_id.id, 'name': l.product_id.display_name}, 'uom': l.product_id.uom_id.name,
                              'expected': l.expected, 'counted': l.counted, 'difference': l.difference} for l in close.line_ids]
        return data

    @api.model
    @endpoint(write=True)
    def van_close_submit(self, counted_cash, stock=None, note=None, van_id=None):
        """``stock``: ``[{product_id, counted}]`` for the items that were counted (item's own unit). Nothing moves until
        the closing is accepted."""
        van = self._my_van(van_id)
        van.lock_for_update()
        Close = self.env['supply.van.close']
        if Close.search_count([('van_id', '=', van.id), ('state', '=', 'submitted')], limit=1):
            raise ApiError('user_error', _("A closing of this van is still waiting to be accepted."))
        counted_cash = float(counted_cash or 0)
        if counted_cash < 0:
            raise ApiError('validation_error', _("The amount must be greater than zero."), 'counted_cash')
        counted = {}
        for item in stock or []:
            product = self._get('product.product', item.get('product_id'), 'product_id')
            counted[product] = float(item.get('counted') or 0)
            if counted[product] < 0:
                raise ApiError('validation_error', _("A counted quantity cannot be negative."), 'stock')
        held = {p.id: q for p, q in self.env['stock.quant']._read_group(
            [('location_id.warehouse_id', '=', van.warehouse_id.id), ('location_id.usage', '=', 'internal'),
             ('product_id', 'in', [p.id for p in counted])], ['product_id'], ['quantity:sum'])}
        last = Close.search([('van_id', '=', van.id)], limit=1, order='date desc, id desc')
        since = Domain('van_id', '=', van.id) & (Domain('create_date', '>', last.create_date) if last else Domain.TRUE)
        visits = self.env['supply.van.visit'].search(since)
        sales = visits.filtered('sale_id')
        close = Close.create({
            'van_id': van.id, 'ext_user_id': self._actor().id, 'expected_cash': self._cash_balance(van.journal_id),
            'counted_cash': counted_cash, 'sale_count': len(sales), 'sale_total': sum(sales.mapped('amount_sale')),
            'collected_total': sum(visits.mapped('amount_paid')), 'visit_count': len(visits.partner_id),
            'note': (note or '').strip() or False,
            'line_ids': [fields.Command.create({'product_id': p.id, 'expected': held.get(p.id, 0.0), 'counted': q})
                         for p, q in counted.items()],
        })
        return self._van_close_data(close)

    @api.model
    @api.readonly
    @endpoint()
    def van_close_search(self, van_id=None, state=None, offset=0, limit=50):
        self._require('van_manage')
        limit, offset = max(1, min(int(limit or 50), 200)), int(offset or 0)
        domain = [('company_id', '=', self.env.company.id)]
        if van_id:
            domain.append(('van_id', '=', int(van_id)))
        if state:
            domain.append(('state', '=', state))
        Close = self.env['supply.van.close']
        return {'_page': {'data': [self._van_close_data(c) for c in Close.search(domain, offset=offset, limit=limit)],
                          'total': Close.search_count(domain), 'offset': offset, 'limit': limit}}

    def _waiting_close(self, close_id):
        self._require('van_manage')
        close = self._get('supply.van.close', close_id)
        close.lock_for_update()
        close.invalidate_recordset()
        if close.state != 'submitted':
            raise ApiError('nothing_to_do', _("This closing was already accepted."))
        return close

    @api.model
    @endpoint(write=True)
    def van_close_accept(self, id, to_journal_id=None):
        """Receive the counted cash into ``to_journal_id``. Stock differences are recorded, not corrected here."""
        close = self._waiting_close(id)
        if close.counted_cash > 0:
            if not to_journal_id:
                raise ApiError('validation_error', _("Choose where the cash goes."), 'to_journal_id')
            # the cash is in hand and counted: it moves even if the records say there is less
            api_ = self.with_context(treasury_cash_counted=True)
            moved = self.cash_transfer.__wrapped__(api_, close.van_id.journal_id.id, to_journal_id, close.counted_cash,
                                                   ref=_("Closing of %s", close.van_id.name))
            close.payment_id = moved['id']
        close.write({'state': 'accepted', 'accepted_ext_user_id': self._actor().id})
        return self._van_close_data(close)

    @api.model
    @endpoint(write=True)
    def van_close_reject(self, id):
        """Send it back: the salesman counts again."""
        close = self._waiting_close(id)
        van = close.van_id
        close.unlink()
        return {'id': int(id), 'van': {'id': van.id, 'name': van.name}}

    # ------------------------------------------------------------------
    # the vans, for the manager
    # ------------------------------------------------------------------
    def _van_data(self, van):
        today = self._van_day(fields.Datetime.now())
        visits = self.env['supply.van.visit'].search([('van_id', '=', van.id), ('day', '=', today)])
        planned = van.stop_ids.filtered(lambda s: not s.days or str(today.weekday()) in s.days).partner_id
        last = self.env['supply.van.close'].search([('van_id', '=', van.id), ('state', '=', 'accepted')], limit=1)
        return {
            'id': van.id, 'name': van.name, 'active': van.active, 'warehouse': self._warehouse_data(van.warehouse_id),
            'journal': {'id': van.journal_id.id, 'name': van.journal_id.name}, 'cash': self._cash_balance(van.journal_id),
            'ext_user': {'id': van.ext_user_id.id, 'name': van.ext_user_id.name} if van.ext_user_id else None,
            'route': [{'partner': {'id': s.partner_id.id, 'name': s.partner_id.name}, 'days': s.days or ''} for s in van.stop_ids],
            'today': {'planned': len(planned), 'visited': len(planned & visits.partner_id), 'customers': len(visits.partner_id),
                      'sales': sum(visits.mapped('amount_sale')), 'collected': sum(visits.mapped('amount_paid')),
                      'notices': len(visits.filtered('notice'))},
            'last_close': self._iso(last.date) if last else None,
        }

    @api.model
    @api.readonly
    @endpoint()
    def van_list(self):
        self._require('van_manage')
        return [self._van_data(v) for v in self.env['supply.van'].with_context(active_test=False).search(
            [('company_id', '=', self.env.company.id)], order='active desc, name')]

    @api.model
    @endpoint(write=True)
    def van_save(self, values, id=None):
        """``values``: name, warehouse_id, journal_id (empty = a new cash box for this van), ext_user_id, active,
        route ``[{partner_id, days}]`` in visiting order."""
        self._require('van_manage')
        allowed = {'name', 'warehouse_id', 'journal_id', 'ext_user_id', 'active', 'route'}
        unknown = sorted(set(values or {}) - allowed)
        if unknown:
            raise ApiError('validation_error', _("Unknown field: %s", ', '.join(unknown)), unknown[0])
        van = self._get('supply.van', id) if id else self.env['supply.van']
        vals = {}
        if 'name' in values or not van:
            vals['name'] = (values.get('name') or '').strip()
            if not vals['name']:
                raise ApiError('validation_error', _("Write the van's name."), 'name')
        if 'warehouse_id' in values or not van:
            if not values.get('warehouse_id'):
                raise ApiError('validation_error', _("Choose the warehouse."), 'warehouse_id')
            vals['warehouse_id'] = self._warehouse(values['warehouse_id']).id
        if values.get('journal_id'):
            journal = self._cash_journal(values['journal_id'])
            if journal.type != 'cash' or not journal.default_account_id:
                raise ApiError('validation_error', _("Choose a cash journal with an account."), 'journal_id')
            vals['journal_id'] = journal.id
        elif not van:
            # opening a cash box is the app manager's decision, not a right of the integration account
            vals['journal_id'] = self.env['account.journal'].sudo().create(
                {'name': _("Cash of %s", vals['name']), 'type': 'cash', 'company_id': self.env.company.id}).id
        if 'ext_user_id' in values:
            vals['ext_user_id'] = self._get('external.user', values['ext_user_id'], 'ext_user_id').id if values['ext_user_id'] else False
        if 'active' in values:
            vals['active'] = bool(values['active'])
        if 'route' in values:
            seen, stops = set(), []
            for i, stop in enumerate(values['route'] or []):
                partner = self._van_customer(stop.get('partner_id'))
                if partner.id not in seen:
                    seen.add(partner.id)
                    stops.append(fields.Command.create({'partner_id': partner.id, 'days': stop.get('days') or False, 'sequence': i}))
            vals['stop_ids'] = [fields.Command.clear()] + stops
        if van:
            van.write(vals)
        else:
            van = self.env['supply.van'].create(vals)
        return self._van_data(van)

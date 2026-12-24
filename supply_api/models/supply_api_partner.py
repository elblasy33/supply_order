from dateutil.relativedelta import relativedelta

from odoo import _, api, fields, models
from odoo.fields import Domain

from .supply_api import ApiError, endpoint, ROLE_MATRIX

ROLE_MATRIX['partner_ledger'] = {'accountant', 'manager'}
ROLE_MATRIX['partner_update'] = {'sales', 'accountant', 'manager'}
ACCOUNT_TYPE = {'customer': 'asset_receivable', 'vendor': 'liability_payable'}


class SupplyApiPartner(models.AbstractModel):
    _inherit = 'supply.api'

    def _ledger_kind(self, kind):
        if kind not in ACCOUNT_TYPE:
            raise ApiError('validation_error', _("kind must be 'customer' or 'vendor'."), 'kind')
        return kind, 1 if kind == 'customer' else -1

    def _ledger_domain(self, kind):
        return [('account_id.account_type', '=', ACCOUNT_TYPE[kind]), ('parent_state', '=', 'posted'),
                ('partner_id', '!=', False)]

    @api.model
    @api.readonly
    @endpoint()
    def partner_balances(self, kind, query=None, include_zero=False, offset=0, limit=50):
        """Each customer's (they owe us) or vendor's (we owe them) open balance, from posted entries."""
        self._require('partner_ledger')
        kind, sign = self._ledger_kind(kind)
        limit = max(1, min(int(limit or 50), 200))
        domain = self._ledger_domain(kind)
        if query:
            domain.append(('partner_id', 'ilike', query))
        rows = self.env['account.move.line']._read_group(
            domain, ['partner_id'], ['debit:sum', 'credit:sum', 'balance:sum', 'amount_residual:sum', 'date:max'])
        data = [{'partner': {'id': p.id, 'name': p.display_name}, 'debit': d, 'credit': c, 'balance': sign * b,
                 'last_date': str(last) if last else None}
                for p, d, c, b, _res, last in rows]
        if not include_zero:
            data = [r for r in data if abs(r['balance']) > 0.004]
        data.sort(key=lambda r: -abs(r['balance']))
        total = sum(r['balance'] for r in data)
        page = data[int(offset or 0):int(offset or 0) + limit]
        return {'_page': {'data': page, 'total': len(data), 'offset': int(offset or 0), 'limit': limit,
                          'balance_total': total}}

    @api.model
    @api.readonly
    @endpoint()
    def partner_statement(self, kind, partner_id, date_from=None, date_to=None):
        """Statement of account: opening balance, every posted entry with a running balance, closing balance.
        The balance is what the partner owes us (customer) or what we owe the partner (vendor)."""
        self._require('partner_ledger')
        kind, sign = self._ledger_kind(kind)
        partner = self._get('res.partner', partner_id, 'partner_id')
        Line = self.env['account.move.line']
        base = self._ledger_domain(kind) + [('partner_id', '=', partner.id)]
        opening = 0.0
        if date_from:
            opening = sign * sum(Line.search(base + [('date', '<', date_from)]).mapped('balance'))
        domain = list(base)
        if date_from:
            domain.append(('date', '>=', date_from))
        if date_to:
            domain.append(('date', '<=', date_to))
        lines = Line.search(domain, order='date, id', limit=2000)
        running, out = opening, []
        for l in lines:
            running += sign * l.balance
            out.append({
                'id': l.id, 'date': str(l.date), 'due': str(l.date_maturity) if l.date_maturity else None,
                'document': {'id': l.move_id.id, 'name': l.move_id.name}, 'journal': l.journal_id.name,
                'label': l.name or l.move_id.ref or '', 'debit': l.debit, 'credit': l.credit, 'balance': running,
                'open_amount': abs(l.amount_residual), 'reconciled': bool(l.reconciled)})
        return {
            'partner': {'id': partner.id, 'name': partner.display_name, 'phone': partner.phone or '',
                        'ref': partner.ref or ''},
            'kind': kind, 'date_from': date_from or None, 'date_to': date_to or None,
            'opening': opening, 'debit': sum(lines.mapped('debit')), 'credit': sum(lines.mapped('credit')),
            'closing': running, 'currency': self.env.company.currency_id.name, 'lines': out,
            'truncated': len(lines) >= 2000}

    # ------------------------------------------------------------------
    # the customer (or vendor) in one place
    # ------------------------------------------------------------------
    def _partner_account(self, partners, kind):
        """``{commercial partner id: {balance, overdue, overdue_days, oldest_due}}`` from posted open items.
        Money on account (not matched to an invoice yet) is taken off what is overdue."""
        kind, sign = self._ledger_kind(kind)
        today = fields.Date.context_today(self)
        Line = self.env['account.move.line'].sudo()
        base = Domain(self._ledger_domain(kind)) & Domain('partner_id.commercial_partner_id', 'in', partners.ids) \
            & Domain('company_id', '=', self.env.company.id)
        result = {p.id: {'balance': 0.0, 'overdue': 0.0, 'overdue_days': 0, 'oldest_due': None} for p in partners}
        for partner, balance in Line._read_group(base, ['partner_id'], ['balance:sum']):
            result[partner.commercial_partner_id.id]['balance'] += sign * balance
        late = base & Domain('reconciled', '=', False) & Domain('date_maturity', '<', today) \
            & Domain('balance', '>' if sign > 0 else '<', 0)
        for partner, residual, oldest in Line._read_group(late, ['partner_id'], ['amount_residual:sum', 'date_maturity:min']):
            row = result[partner.commercial_partner_id.id]
            row['overdue'] += sign * residual
            row['oldest_due'] = min(filter(None, (row['oldest_due'], oldest)))
        for row in result.values():
            row['overdue'] = max(0.0, min(row['overdue'], row['balance']))
            if row['overdue'] < 0.005:
                row.update(overdue=0.0, oldest_due=None)
            else:
                row['overdue_days'] = (today - row['oldest_due']).days
            row['oldest_due'] = str(row['oldest_due']) if row['oldest_due'] else None
        return result

    def _address(self, partner):
        return ', '.join(filter(None, (partner.street, partner.street2, partner.city)))

    def _credit_limit(self, partner):
        """0 = no limit."""
        return max(0.0, partner.sudo().credit_limit)

    @api.model
    @api.readonly
    @endpoint()
    def partner_search(self, kind='customer', query=None, late=False, offset=0, limit=50):
        """Customers (or vendors) with their balance, what is overdue and their credit limit."""
        kind, _sign = self._ledger_kind(kind)
        limit, offset = max(1, min(int(limit or 50), 200)), int(offset or 0)
        Partner = self.env['res.partner']
        rank = 'customer_rank' if kind == 'customer' else 'supplier_rank'
        domain = Domain('parent_id', '=', False) & (Domain(rank, '>', 0))
        if query:
            like = self._like(query.strip())
            domain &= Domain('name', '=ilike', like) | Domain('ref', 'ilike', query) | Domain('phone', 'ilike', query)
        if late:
            everyone = Partner.search(domain)
            accounts = self._partner_account(everyone, kind)
            rows = everyone.filtered(lambda p: accounts[p.id]['overdue']).sorted(lambda p: -accounts[p.id]['overdue'])
            total, page = len(rows), rows[offset:offset + limit]
        else:
            total, page = Partner.search_count(domain), Partner.search(domain, offset=offset, limit=limit, order='name, id')
            accounts = self._partner_account(page, kind)
        return {'_page': {'data': [dict(accounts[p.id], id=p.id, name=p.display_name, ref=p.ref or '', phone=p.phone or '',
                                        credit_limit=self._credit_limit(p)) for p in page],
                          'total': total, 'offset': offset, 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def partner_status(self, partner_id, kind='customer'):
        """What to know before selling: balance, overdue, credit limit. Small and quick (asked on every pick)."""
        partner = self._get('res.partner', partner_id, 'partner_id').commercial_partner_id
        return dict(self._partner_account(partner, kind)[partner.id], id=partner.id, name=partner.display_name,
                    phone=partner.phone or '', credit_limit=self._credit_limit(partner),
                    currency=self.env.company.currency_id.name)

    # the two kinds of order lines: model, quantity, unit, order's date, "it was really ordered"
    _HISTORY = {
        'customer': [('sale.order.line', 'product_uom_qty', 'product_uom_id', [('order_id.state', '=', 'sale')]),
                     ('supply.order.line', 'qty_requested', 'uom_id', [
                         ('order_id.order_type', '=', 'sale'), ('order_id.state', 'in', ('confirmed', 'closed'))])],
        'vendor': [('purchase.order.line', 'product_qty', 'uom_id', [('order_id.state', '=', 'purchase')]),
                   ('supply.order.line', 'qty_requested', 'uom_id', [
                       ('order_id.order_type', '=', 'purchase'), ('order_id.state', 'in', ('confirmed', 'closed'))])],
    }

    @api.model
    @api.readonly
    @endpoint()
    def partner_profile(self, partner_id, kind='customer'):
        """One partner: contact, account, what they take and at which last price, and their last documents."""
        kind, sign = self._ledger_kind(kind)
        partner = self._get('res.partner', partner_id, 'partner_id').commercial_partner_id
        status = self._partner_account(partner, kind)[partner.id]
        mine = Domain('order_id.partner_id', 'child_of', partner.id)
        items, year = {}, fields.Datetime.now() - relativedelta(years=1)
        for model, qty, uom, really in self._HISTORY[kind]:
            lines = self.env[model].search(mine & Domain(really) & Domain('product_id', '!=', False)
                                           & Domain('order_id.date_order', '>=', year), limit=3000)
            for line in lines:
                if model != 'supply.order.line' and line.order_id.supply_order_id:
                    continue  # the same sale again: made from a supply order that is counted below
                row = items.setdefault(line.product_id, {'orders': set(), 'quantity': 0.0, 'last': None})
                row['orders'].add((model, line.order_id.id))
                row['quantity'] += line[uom]._compute_quantity(line[qty], line.product_id.uom_id, round=False)
                if not row['last'] or line.order_id.date_order > row['last'].order_id.date_order:
                    row.update(last=line, uom=line[uom])
        top = sorted(items.items(), key=lambda i: (-len(i[1]['orders']), -i[1]['last'].order_id.date_order.timestamp()))[:30]
        Move = self.env['account.move']
        invoices = Move.search(Domain('partner_id', 'child_of', partner.id) & Domain('state', '=', 'posted')
                               & Domain('move_type', 'in', ('out_invoice', 'out_refund') if kind == 'customer' else ('in_invoice', 'in_refund')),
                               order='invoice_date desc, id desc', limit=8)
        paid = self.env['account.move.line'].sudo().search(
            Domain(self._ledger_domain(kind)) & Domain('partner_id', 'child_of', partner.id)
            & Domain('payment_id', '!=', False) & Domain('balance', '<' if sign > 0 else '>', 0), order='date desc, id desc', limit=1)
        order_type = 'sale' if kind == 'customer' else 'purchase'
        k = self._kind(order_type)
        supply = self.env['supply.order'].search([('partner_id', 'child_of', partner.id), ('order_type', '=', order_type)],
                                                 order='date_order desc, id desc', limit=5)
        trade = self.env[k.model].search([('partner_id', 'child_of', partner.id), ('supply_order_id', '=', False)],
                                         order='date_order desc, id desc', limit=5)
        return dict(
            status, id=partner.id, name=partner.display_name, kind=kind, ref=partner.ref or '', phone=partner.phone or '',
            email=partner.email or '', vat=partner.vat or '', address=self._address(partner),
            credit_limit=self._credit_limit(partner), currency=self.env.company.currency_id.name,
            last_payment={'date': str(paid.date), 'amount': abs(paid.balance)} if paid else None,
            items=[{'product': {'id': p.id, 'name': p.display_name}, 'orders': len(r['orders']), 'quantity': r['quantity'],
                    'uom': p.uom_id.name, 'last_price': r['last'].price_unit, 'last_discount': r['last'].discount,
                    'last_uom': r['uom'].name, 'last_date': self._iso(r['last'].order_id.date_order)} for p, r in top],
            invoices=[self._invoice_data(m, detail=False) for m in invoices],
            supply_orders=[self._order_data(o, detail=False) for o in supply],
            trade_orders=[self._trade_data(o, k, detail=False) for o in trade])

    @api.model
    @endpoint(write=True)
    def partner_update(self, partner_id, values):
        """``phone`` and ``credit_limit`` (0 = none) of a partner."""
        self._require('partner_update')
        partner = self._get('res.partner', partner_id, 'partner_id').commercial_partner_id
        unknown = set(values or {}) - {'phone', 'credit_limit'}
        if unknown:
            raise ApiError('validation_error', _("Unknown field: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        vals = {}
        if 'phone' in values:
            vals['phone'] = (values['phone'] or '').strip() or False
        if 'credit_limit' in values:
            try:
                vals['credit_limit'] = float(values['credit_limit'] or 0)
            except (TypeError, ValueError):
                vals['credit_limit'] = -1
            if not 0 <= vals['credit_limit'] < 1e12:
                raise ApiError('validation_error', _("The credit limit must be zero or more."), 'credit_limit')
        # who may do it is the app's role check, not the integration user's groups
        partner.sudo().write(vals)
        return {'id': partner.id, 'phone': partner.phone or '', 'credit_limit': self._credit_limit(partner)}

    @api.model
    @api.readonly
    @endpoint()
    def order_template(self, source, kind, partner_id=None, order_id=None):
        """An order to start a new one from: ``order_id``, or else the partner's last one that was not cancelled.
        ``source``: ``supply`` or ``trade``. Items that can no longer be sold are listed in ``skipped``.
        Prices are left out on purpose: the new document asks for today's."""
        k = self._kind(kind)
        if source not in ('supply', 'trade'):
            raise ApiError('validation_error', _("source must be 'supply' or 'trade'."), 'source')
        model = 'supply.order' if source == 'supply' else k.model
        qty, uom = ('qty_requested', 'uom_id') if source == 'supply' else (k.qty, k.uom)
        if order_id:
            order = self._get(model, order_id, 'order_id')
        else:
            partner = self._get('res.partner', partner_id, 'partner_id')
            domain = Domain('partner_id', 'child_of', partner.commercial_partner_id.id) & Domain('state', '!=', 'cancel')
            if source == 'supply':
                domain &= Domain('order_type', '=', kind)
            order = self.env[model].search(domain, order='date_order desc, id desc', limit=1)
            if not order:
                return None
        lines = order.line_ids if source == 'supply' else order.order_line.filtered(lambda l: not l.display_type)
        role = 'customer' if kind == 'sale' else 'vendor'
        merged, skipped = {}, []
        for line in lines.filtered('product_id'):
            product = line.product_id
            if not product.active or line[qty] <= 0:
                skipped.append(product.display_name)
                continue
            row = merged.setdefault((product, line[uom]), {'product': None, 'quantity': 0.0, 'uom_id': line[uom].id})
            row['quantity'] += line[qty]
        for (product, unit), row in merged.items():
            row['product'] = self._lookup_product(product, role, unit)
        warehouse = order.warehouse_id if source == 'supply' else self._trade_warehouse(order, k)
        partner = order.partner_id
        return {'order': {'id': order.id, 'name': order.name, 'date': self._iso(order.date_order)},
                'partner': {'id': partner.id, 'name': partner.name or partner.display_name, 'ref': partner.ref or '', 'phone': partner.phone or ''},
                'warehouse_id': warehouse.id or None, 'with_taxes': order.with_taxes if source == 'supply' else order.app_with_taxes,
                'lines': list(merged.values()), 'skipped': skipped}

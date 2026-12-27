from odoo import _, api, fields, models
from odoo.exceptions import ValidationError
from odoo.fields import Domain
from odoo.tools import SQL

from odoo.addons.supply_api.models.supply_api import ApiError, endpoint, ROLE_MATRIX

ROLE_MATRIX.update({
    'cash_entry': {'accountant', 'manager'},
    'cash_transfer': {'accountant', 'manager'},
    'invoice_pay': {'accountant', 'manager'},
    'expense_create': {'accountant', 'manager'},
    'owner_view': {'accountant', 'manager'},
    'owner_transfer': {'accountant', 'manager'},
})
CASH_TYPES = ('cash', 'bank')


class SupplyApiCash(models.AbstractModel):
    _inherit = 'supply.api'

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------
    def _cash_journal(self, journal_id, field='journal_id'):
        journal = self._get('account.journal', journal_id, field)
        if journal.type not in CASH_TYPES:
            raise ApiError('validation_error', _("Choose a cash or bank journal."), field)
        if journal.currency_id and journal.currency_id != journal.company_id.currency_id:
            raise ApiError('validation_error', _("Journals in a foreign currency are not supported here."), field)
        return journal

    @staticmethod
    def _cash_amount(amount):
        try:
            amount = float(amount)
        except (TypeError, ValueError):
            amount = 0.0
        if amount <= 0:
            raise ApiError('validation_error', _("The amount must be greater than zero."), 'amount')
        return amount

    def _cash_balance(self, journal):
        account = journal.default_account_id
        if not account:
            return 0.0
        groups = self.env['account.move.line']._read_group(
            [('journal_id', '=', journal.id), ('account_id', '=', account.id), ('parent_state', '=', 'posted')],
            [], ['balance:sum'])
        return groups[0][0] or 0.0

    def _cash_journal_data(self, journal):
        return {'id': journal.id, 'name': journal.name, 'type': journal.type, 'code': journal.code,
                'balance': self._cash_balance(journal), 'currency': journal.company_id.currency_id.name,
                'has_account': bool(journal.default_account_id)}

    def _cash_move_data(self, pay):
        transfer = pay.supply_cash_kind == 'transfer'
        other = pay.paired_internal_transfer_payment_id.journal_id
        return {
            'id': pay.id, 'name': pay.name or pay.move_id.name or '', 'kind': pay.supply_cash_kind or 'expense',
            'date': str(pay.date), 'ref': pay.memo or '', 'state': pay.state,
            'journal': {'id': pay.journal_id.id, 'name': pay.journal_id.name},
            'partner': {'id': pay.partner_id.id, 'name': pay.partner_id.name} if pay.partner_id and not transfer else None,
            'amount': pay.amount,
            'direction': pay.payment_type,
            'counter_journal': {'id': other.id, 'name': other.name} if transfer and other else None,
        }

    def _cash_payment(self, journal, payment_type, date, memo, partner, partner_type, amount, kind, account):
        """A real, posted payment that moves the treasury account directly (no 'payments in process' step)."""
        pay = self.env['account.payment'].create({
            'payment_type': payment_type, 'partner_type': partner_type, 'partner_id': partner.id,
            'amount': amount, 'journal_id': journal.id, 'date': date or fields.Date.context_today(self),
            'memo': memo or False, 'supply_cash_kind': kind, 'destination_account_id': account.id})
        # the treasury account itself, so the balance moves at once (not a 'payments in process' account)
        pay.outstanding_account_id = journal.default_account_id
        pay.action_post()
        return pay

    # ------------------------------------------------------------------
    # journals and history
    # ------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def cash_journals(self):
        journals = self.env['account.journal'].search(
            [('type', 'in', CASH_TYPES), ('default_account_id', '!=', False), ('company_id', '=', self.env.company.id)],
            order='type, name')
        return [self._cash_journal_data(j) for j in journals]

    @api.model
    @api.readonly
    @endpoint()
    def cash_search(self, journal_id=None, kind=None, offset=0, limit=50, query=None, date_from=None, date_to=None, sort=None):
        limit = max(1, min(int(limit or 50), 200))
        domain = [('supply_cash_kind', '!=', False), ('journal_id.type', 'in', CASH_TYPES)]
        if kind:
            domain.append(('supply_cash_kind', '=', kind))
        if journal_id:
            domain.append(('journal_id', '=', int(journal_id)))
        domain = Domain(domain) & self._search_period('date', date_from, date_to, is_date=True)
        if query:
            domain &= Domain('name', 'ilike', query) | Domain('partner_id.name', 'ilike', query) | Domain('memo', 'ilike', query)
        Pay = self.env['account.payment']
        moves = Pay.search(domain, offset=int(offset or 0), limit=limit, order=self._search_sort(sort, 'date', 'amount'))
        return {'_page': {'data': [self._cash_move_data(m) for m in moves], 'total': Pay.search_count(domain),
                          'offset': int(offset or 0), 'limit': limit}}

    # ------------------------------------------------------------------
    # receipts and payments: posted against the partner account, never reconciled
    # ------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def cash_entry(self, journal_id, partner_id, direction, partner_kind, amount, date=None, ref=None):
        """Money in (``in``) or out (``out``) of a cash/bank journal for a customer or a vendor.

        The entry debits/credits the partner's receivable or payable account; it stays an open item on the
        partner (an advance or an amount on account) and is not matched to any invoice."""
        self._require('cash_entry')
        if direction not in ('in', 'out'):
            raise ApiError('validation_error', _("direction must be 'in' or 'out'."), 'direction')
        if partner_kind not in ('customer', 'vendor'):
            raise ApiError('validation_error', _("partner_kind must be 'customer' or 'vendor'."), 'partner_kind')
        journal = self._cash_journal(journal_id)
        if not journal.default_account_id:
            raise ApiError('validation_error', _("The journal has no default account."), 'journal_id')
        partner = self._get('res.partner', partner_id, 'partner_id').commercial_partner_id
        amount = self._cash_amount(amount)
        account = partner.property_account_receivable_id if partner_kind == 'customer' \
            else partner.property_account_payable_id
        pay = self._cash_payment(
            journal, 'inbound' if direction == 'in' else 'outbound', date, ref, partner,
            'customer' if partner_kind == 'customer' else 'supplier', amount,
            'receipt' if direction == 'in' else 'payment', account)
        return self._cash_move_data(pay)

    @api.model
    @endpoint(write=True)
    def invoice_pay(self, id, journal_id, amount, date=None, ref=None):
        """Collect a customer invoice (or pay a vendor bill) into (from) a cash/bank journal, matched to it at once.
        ``amount`` may be a part of what is left, never more."""
        self._require('invoice_pay')
        move = self._get('account.move', id)
        if move.move_type not in ('out_invoice', 'in_invoice') or move.state != 'posted':
            raise ApiError('validation_error', _("Only a posted invoice can be paid here."))
        journal = self._cash_journal(journal_id)
        if not journal.default_account_id:
            raise ApiError('validation_error', _("The journal has no default account."), 'journal_id')
        if move.currency_id != move.company_id.currency_id:
            raise ApiError('validation_error', _("Invoices in a foreign currency are paid in Odoo."))
        # two people collecting the same invoice at the same time: the second one sees what the first has left
        move.lock_for_update()
        move.invalidate_recordset()
        currency = move.currency_id
        amount = currency.round(self._cash_amount(amount))
        if currency.compare_amounts(amount, move.amount_residual) > 0:
            raise ApiError('validation_error', _("Only %s is left to pay on this invoice.", currency.format(move.amount_residual)), 'amount')
        inbound = move.move_type == 'out_invoice'
        open_lines = move.line_ids.filtered(
            lambda l: l.account_id.account_type in ('asset_receivable', 'liability_payable') and not l.reconciled)
        account = open_lines.account_id[:1]
        pay = self._cash_payment(
            journal, 'inbound' if inbound else 'outbound', date, ref or move.name, move.commercial_partner_id,
            'customer' if inbound else 'supplier', amount, 'receipt' if inbound else 'payment', account)
        (open_lines.filtered(lambda l: l.account_id == account).sorted('date_maturity')
         | pay.move_id.line_ids.filtered(lambda l: l.account_id == account)).reconcile()
        return dict(self._cash_move_data(pay), invoice=self._invoice_data(move, detail=False))

    @api.model
    @api.readonly
    @endpoint()
    def cash_read(self, id):
        """One voucher, with what its printed receipt says."""
        pay = self._get('account.payment', id)
        if not pay.supply_cash_kind:
            raise ApiError('not_found', _("The record no longer exists."), 'id')
        data = self._cash_move_data(pay)
        company, partner = pay.company_id, pay.partner_id.commercial_partner_id
        owner = pay.supply_cash_kind == 'owner'
        kind = 'owner' if owner else 'customer' if pay.partner_type == 'customer' else 'vendor'
        if owner:
            balance = self._owner_totals(pay.destination_account_id)[pay.destination_account_id]['balance']
        else:
            balance = self._partner_account(partner, kind)[partner.id]['balance'] if data['partner'] else None
        invoices = pay.reconciled_invoice_ids | pay.reconciled_bill_ids
        data.update(
            currency=pay.currency_id.name, amount_text=pay.currency_id.amount_to_text(pay.amount), partner_kind=kind,
            company={'name': company.name, 'phone': company.phone or '', 'vat': company.vat or '',
                     'address': self._address(company.partner_id)},
            invoices=[{'id': m.id, 'name': m.name, 'date': str(m.invoice_date) if m.invoice_date else None,
                       'amount_total': m.amount_total, 'amount_residual': m.amount_residual} for m in invoices],
            balance=balance,
            phone=partner.phone or '' if data['partner'] else '')
        return data

    def _cash_transfer_run(self, source, target, amount, date, ref):
        """What the app's transfer does; returns the outgoing payment. ``treasury_transfer`` files it as a document."""
        return self._cash_transfer_payments(source, target, amount, date, ref)

    def _cash_transfer_payments(self, source, target, amount, date, ref):
        """The two paired payments of a transfer: out of ``source``, into ``target``, through the transit account."""
        transit = source.company_id.transfer_account_id
        partner = source.company_id.partner_id
        out = self._cash_payment(source, 'outbound', date, ref, partner, 'supplier', amount, 'transfer', transit)
        inc = self._cash_payment(target, 'inbound', date, ref, partner, 'customer', amount, 'transfer', transit)
        out.paired_internal_transfer_payment_id, inc.paired_internal_transfer_payment_id = inc, out
        if transit.reconcile:
            (out | inc).move_id.line_ids.filtered(lambda l: l.account_id == transit).reconcile()
        return out

    @api.model
    @endpoint(write=True)
    def cash_transfer(self, from_journal_id, to_journal_id, amount, date=None, ref=None):
        """Move money between two treasuries (cash <-> bank): one entry in each journal."""
        self._require('cash_transfer')
        source = self._cash_journal(from_journal_id, 'from_journal_id')
        target = self._cash_journal(to_journal_id, 'to_journal_id')
        if source == target:
            raise ApiError('validation_error', _("Choose two different journals."), 'to_journal_id')
        if not source.default_account_id or not target.default_account_id:
            raise ApiError('validation_error', _("The journal has no default account."), 'from_journal_id')
        amount = self._cash_amount(amount)
        transit = source.company_id.transfer_account_id
        if not transit:
            raise ApiError('validation_error', _("Set the company's internal transfer account first."), 'from_journal_id')
        return self._cash_move_data(self._cash_transfer_run(source, target, amount, date, ref))

    # ------------------------------------------------------------------
    # company-paid expenses (hr_expense)
    # ------------------------------------------------------------------
    def _expense_employee(self):
        """The one employee every company-paid expense is booked on (expenses are never an employee's)."""
        params = self.env['ir.config_parameter'].sudo()
        employee = self.env['hr.employee'].sudo().browse(params.get_int('supply_cash.expense_employee_id')).exists()
        if not employee:
            employee = self.env['hr.employee'].sudo().create({
                'name': _("Company expenses"), 'company_id': self.env.company.id})
            params.set_int('supply_cash.expense_employee_id', employee.id)
        return employee

    @api.model
    @api.readonly
    @endpoint()
    def expense_products(self, query=None, limit=30):
        limit = max(1, min(int(limit or 30), 100))
        domain = [('can_be_expensed', '=', True)]
        if query:
            domain += ['|', ('name', 'ilike', query), ('default_code', 'ilike', query)]
        return [{'id': p.id, 'name': p.display_name, 'code': p.default_code or '', 'cost': p.standard_price}
                for p in self.env['product.product'].search(domain, limit=limit, order='name')]

    @api.model
    @endpoint(write=True)
    def expense_create(self, journal_id, product_id, amount, date=None, name=None, notes=None):
        """A company-paid expense taken from a cash/bank journal; approved and posted at once."""
        self._require('expense_create')
        journal = self._cash_journal(journal_id)
        product = self._get('product.product', product_id, 'product_id')
        if not product.can_be_expensed:
            raise ApiError('validation_error', _("This product cannot be expensed."), 'product_id')
        amount = self._cash_amount(amount)
        line = journal.outbound_payment_method_line_ids[:1]
        if not line:
            raise ApiError('validation_error', _("The journal has no outgoing payment method."), 'journal_id')
        if not line.payment_account_id:
            # pay straight out of the treasury account (no 'payments in process' step), as the other vouchers do
            line.sudo().payment_account_id = journal.default_account_id
        employee = self._expense_employee()
        # Approval rights belong to the app's own role check, not to the integration user's Odoo groups.
        expense = self.env['hr.expense'].sudo().create({
            'name': name or product.display_name, 'employee_id': employee.id, 'product_id': product.id,
            'payment_mode': 'company_account', 'payment_method_line_id': line.id,
            'total_amount_currency': amount, 'quantity': 1,
            'date': date or fields.Date.context_today(self), 'description': notes or False,
            'company_id': journal.company_id.id, 'supply_app_user_id': self._actor().id})
        try:
            expense.action_submit()
            if expense.state == 'submitted':
                expense.action_approve()
        except ValidationError:
            raise
        move = expense.account_move_id
        # the entries of company-paid expenses are created as drafts: post them so the treasury balance moves
        (move | move.origin_payment_id.move_id).filtered(lambda m: m.state == 'draft').action_post()
        return {'id': expense.id, 'name': expense.name, 'state': expense.state, 'amount': expense.total_amount,
                'date': str(expense.date), 'product': {'id': product.id, 'name': product.display_name},
                'journal': {'id': journal.id, 'name': journal.name},
                'move': {'id': move.id, 'name': move.name} if move else None}

    @api.model
    @api.readonly
    @endpoint()
    def expense_search(self, journal_id=None, offset=0, limit=50, date_from=None, date_to=None, sort=None,
                       query=None, source=None):
        """Every expense of the company, made in the app or in Odoo. ``source``: 'app', 'odoo' or both."""
        limit = max(1, min(int(limit or 50), 200))
        domain = Domain('company_id', '=', self.env.company.id) & self._search_period('date', date_from, date_to, is_date=True)
        if journal_id:
            domain &= Domain('payment_mode', '=', 'company_account') \
                & Domain('payment_method_line_id.journal_id', '=', int(journal_id))
        if source in ('app', 'odoo'):
            domain &= Domain('supply_source', '=', source)
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('product_id.name', 'ilike', query)
                       | Domain('employee_id.name', 'ilike', query))
        Expense = self.env['hr.expense'].sudo()  # visibility is the app's role check, not Odoo's expense rules
        rows = Expense.search(domain, offset=int(offset or 0), limit=limit,
                              order=self._search_sort(sort, 'date', 'total_amount', 'payment_method_line_id'))
        generic = self.env['ir.config_parameter'].sudo().get_int('supply_cash.expense_employee_id')
        return {'_page': {'data': [self._expense_data(e, generic) for e in rows], 'total': Expense.search_count(domain),
                          'offset': int(offset or 0), 'limit': limit}}

    @staticmethod
    def _expense_data(expense, generic_employee_id):
        # an employee who paid from their own pocket: no treasury has moved yet
        journal = expense.payment_method_line_id.journal_id if expense.payment_mode == 'company_account' else None
        employee = expense.employee_id if expense.employee_id.id != generic_employee_id else None
        return {'id': expense.id, 'name': expense.name or '', 'state': expense.state, 'amount': expense.total_amount,
                'date': str(expense.date) if expense.date else None,
                'product': {'id': expense.product_id.id, 'name': expense.product_id.display_name or ''},
                'journal': {'id': journal.id, 'name': journal.name} if journal else None,
                'employee': {'id': employee.id, 'name': employee.name} if employee else None,
                'source': expense.supply_source, 'created_by': expense.supply_app_user_id.name or expense.create_uid.name or ''}

    # ------------------------------------------------------------------
    # current accounts of the owners: money they take out of, or put into, the company
    # ------------------------------------------------------------------
    def _owner_account(self, account_id):
        account = self._get('account.account', account_id, 'account_id')
        if not account.supply_owner_id or self.env.company not in account.company_ids:
            raise ApiError('validation_error', _("This is not the current account of a partner."), 'account_id')
        return account

    def _owner_domain(self, accounts):
        return Domain('account_id', 'in', accounts.ids) & Domain('parent_state', '=', 'posted') \
            & Domain('company_id', '=', self.env.company.id)

    def _owner_totals(self, accounts):
        """``{account: {put_in, taken, balance, last_date}}``; a positive balance is what the company owes the owner."""
        result = {a: {'put_in': 0.0, 'taken': 0.0, 'balance': 0.0, 'last_date': None} for a in accounts}
        for account, debit, credit, last in self.env['account.move.line']._read_group(
                self._owner_domain(accounts), ['account_id'], ['debit:sum', 'credit:sum', 'date:max']):
            result[account] = {'put_in': credit, 'taken': debit, 'balance': credit - debit, 'last_date': str(last)}
        return result

    def _owner_data(self, account, totals):
        return dict(totals[account], id=account.id, name=account.name, code=account.code or '',
                    partner={'id': account.supply_owner_id.id, 'name': account.supply_owner_id.name},
                    currency=self.env.company.currency_id.name)

    @api.model
    @api.readonly
    @endpoint()
    def owner_accounts(self):
        self._require('owner_view')
        accounts = self.env['account.account'].search(
            [('supply_owner_id', '!=', False), ('company_ids', 'in', self.env.company.id)], order='id')
        totals = self._owner_totals(accounts)
        return [self._owner_data(a, totals) for a in accounts]

    @api.model
    @api.readonly
    @endpoint()
    def owner_statement(self, id, date_from=None, date_to=None):
        """Every posted entry of the account, whoever made it, with a running balance."""
        self._require('owner_view')
        account = self._owner_account(id)
        Line, base = self.env['account.move.line'], self._owner_domain(account)
        opening = 0.0
        if date_from:
            opening = -(Line._read_group(base & Domain('date', '<', date_from), [], ['balance:sum'])[0][0] or 0.0)
        lines = Line.search(base & self._search_period('date', date_from, date_to, is_date=True), order='date, id', limit=2000)
        running, out = opening, []
        for line in lines:
            running -= line.balance
            pay = line.payment_id if line.payment_id.supply_cash_kind == 'owner' else None
            out.append({'id': line.id, 'date': str(line.date), 'document': line.move_id.name or '',
                        'journal': line.journal_id.name, 'label': (pay and pay.memo) or line.name or line.move_id.ref or '',
                        'debit': line.debit, 'credit': line.credit, 'balance': running, 'voucher_id': pay.id if pay else None})
        return {'account': self._owner_data(account, self._owner_totals(account)), 'date_from': date_from or None,
                'date_to': date_to or None, 'opening': opening, 'debit': sum(lines.mapped('debit')),
                'credit': sum(lines.mapped('credit')), 'closing': running, 'lines': out, 'truncated': len(lines) >= 2000}

    @api.model
    @endpoint(write=True)
    def owner_transfer(self, account_id, journal_id, direction, amount, date=None, ref=None):
        """Money ``out`` of a treasury to the current account of an owner, or ``in`` from the owner to the treasury."""
        self._require('owner_transfer')
        if direction not in ('in', 'out'):
            raise ApiError('validation_error', _("direction must be 'in' or 'out'."), 'direction')
        account = self._owner_account(account_id)
        journal = self._cash_journal(journal_id)
        if not journal.default_account_id:
            raise ApiError('validation_error', _("The journal has no default account."), 'journal_id')
        currency = journal.company_id.currency_id
        amount = currency.round(self._cash_amount(amount))
        if direction == 'out' and journal.type == 'cash':
            # two people emptying the same treasury at once: the second one starts over and sees what is left
            self.env.cr.execute(SQL("UPDATE account_journal SET write_date = write_date WHERE id = %s", journal.id))
            balance = self._cash_balance(journal)
            if currency.compare_amounts(amount, balance) > 0:
                raise ApiError('validation_error', _("%(treasury)s only has %(balance)s.", treasury=journal.name,
                                                     balance=currency.format(balance)), 'amount')
        pay = self._cash_payment(
            journal, 'inbound' if direction == 'in' else 'outbound', date, ref, account.supply_owner_id,
            'customer' if direction == 'in' else 'supplier', amount, 'owner', account)
        return self._cash_move_data(pay)

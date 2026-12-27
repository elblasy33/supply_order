from odoo.exceptions import ValidationError
from odoo.tests import tagged

from odoo.addons.supply_api.tests.test_api import ApiCase


@tagged('post_install', '-at_install')
class TestSupplyCash(ApiCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        Journal = cls.env['account.journal']
        cls.cash = Journal.search([('type', '=', 'cash')], limit=1) or Journal.create(
            {'name': 'Cash', 'type': 'cash', 'code': 'CSH9'})
        cls.bank = Journal.search([('type', '=', 'bank')], limit=1) or Journal.create(
            {'name': 'Bank', 'type': 'bank', 'code': 'BNK9'})
        cls.lunch = cls.env['product.product'].create({'name': 'Team lunch', 'can_be_expensed': True,
                                                       'standard_price': 0})

    def balance(self, journal):
        return next(j['balance'] for j in self.ok(self.api(self.accountant).cash_journals()) if j['id'] == journal.id)

    def test_01_receipt_from_customer_is_not_reconciled(self):
        before = self.balance(self.cash)
        data = self.ok(self.api(self.accountant).cash_entry(
            journal_id=self.cash.id, partner_id=self.customer.id, direction='in', partner_kind='customer',
            amount=250))
        self.assertEqual((data['kind'], data['state'], data['amount']), ('receipt', 'paid', 250))
        self.assertEqual(self.balance(self.cash), before + 250)
        pay = self.env['account.payment'].browse(data['id'])
        self.assertEqual((pay.payment_type, pay.partner_type, pay.state), ('inbound', 'customer', 'paid'))
        line = pay.move_id.line_ids.filtered(lambda l: l.account_id.account_type == 'asset_receivable')
        self.assertEqual((line.credit, line.partner_id, line.reconciled), (250, self.customer, False))

    def test_02_payment_to_vendor_reduces_the_treasury(self):
        before = self.balance(self.bank)
        data = self.ok(self.api(self.accountant).cash_entry(
            journal_id=self.bank.id, partner_id=self.vendor.id, direction='out', partner_kind='vendor',
            amount=40, ref='advance'))
        self.assertEqual((data['kind'], data['ref']), ('payment', 'advance'))
        pay = self.env['account.payment'].browse(data['id'])
        self.assertEqual(self.balance(self.bank), before - 40)
        pay = self.env['account.payment'].browse(data['id'])
        self.assertEqual((pay.payment_type, pay.partner_type), ('outbound', 'supplier'))
        line = pay.move_id.line_ids.filtered(
            lambda l: l.account_id.account_type == 'liability_payable')
        self.assertEqual((line.debit, line.reconciled), (40, False))

    def test_03_transfer_between_treasuries(self):
        self.ok(self.api(self.accountant).cash_entry(
            journal_id=self.cash.id, partner_id=self.customer.id, direction='in', partner_kind='customer', amount=100))
        cash0, bank0 = self.balance(self.cash), self.balance(self.bank)
        data = self.ok(self.api(self.accountant).cash_transfer(
            from_journal_id=self.cash.id, to_journal_id=self.bank.id, amount=100))
        self.assertEqual(data['kind'], 'transfer')
        pay = self.env['account.payment'].browse(data['id'])
        self.assertTrue(pay.paired_internal_transfer_payment_id)
        self.assertEqual(pay.paired_internal_transfer_payment_id.journal_id, self.bank)
        self.assertEqual((self.balance(self.cash), self.balance(self.bank)), (cash0 - 100, bank0 + 100))
        self.bad(self.api(self.accountant).cash_transfer(
            from_journal_id=self.cash.id, to_journal_id=self.cash.id, amount=1), 'validation_error')

    def test_04_validation_and_roles(self):
        api = self.api(self.accountant)
        for amount in (0, -5, 'x'):
            self.bad(api.cash_entry(journal_id=self.cash.id, partner_id=self.customer.id, direction='in',
                                    partner_kind='customer', amount=amount), 'validation_error')
        self.bad(api.cash_entry(journal_id=self.cash.id, partner_id=self.customer.id, direction='up',
                                partner_kind='customer', amount=5), 'validation_error')
        sale = self.env['account.journal'].search([('type', '=', 'sale')], limit=1)
        self.bad(api.cash_entry(journal_id=sale.id, partner_id=self.customer.id, direction='in',
                                partner_kind='customer', amount=5), 'validation_error')
        self.bad(self.api(self.keeper).cash_entry(journal_id=self.cash.id, partner_id=self.customer.id,
                                                  direction='in', partner_kind='customer', amount=5), 'access_denied')

    def test_05_history(self):
        api = self.api(self.accountant)
        self.ok(api.cash_entry(journal_id=self.cash.id, partner_id=self.customer.id, direction='in',
                               partner_kind='customer', amount=7))
        self.ok(api.cash_transfer(from_journal_id=self.cash.id, to_journal_id=self.bank.id, amount=3))
        found = api.cash_search(kind='transfer')
        self.assertTrue(found['ok'] and found['total'] >= 1)
        self.assertTrue(all(r['kind'] == 'transfer' for r in found['data']))

    def test_06_expense_is_company_paid_from_the_chosen_journal(self):
        before = self.balance(self.cash)
        products = self.ok(self.api(self.accountant).expense_products(query='lunch'))
        self.assertEqual([p['id'] for p in products], [self.lunch.id])
        data = self.ok(self.api(self.accountant).expense_create(
            journal_id=self.cash.id, product_id=self.lunch.id, amount=60))
        expense = self.env['hr.expense'].browse(data['id'])
        self.assertEqual((expense.payment_mode, expense.payment_method_line_id.journal_id), ('company_account', self.cash))
        self.assertIn(data['state'], ('paid', 'in_payment', 'posted', 'approved'))
        self.assertTrue(data['move'])
        listed = self.ok(self.api(self.accountant).expense_search())
        self.assertIn(data['id'], [e['id'] for e in listed])
        self.bad(self.api(self.sales).expense_create(
            journal_id=self.cash.id, product_id=self.lunch.id, amount=1), 'access_denied')
        # the cash drawer is lower once the payment is posted
        self.assertEqual(self.balance(self.cash), before - 60)

    # ---- collecting an invoice -----------------------------------------------------------
    def bill(self, move_type, partner, amount):
        move = self.env['account.move'].create({
            'move_type': move_type, 'partner_id': partner.id, 'invoice_date': '2026-01-10',
            'invoice_line_ids': [(0, 0, {'name': 'x', 'quantity': 1, 'price_unit': amount, 'tax_ids': [(5, 0, 0)]})]})
        move.action_post()
        return move

    def test_20_collect_an_invoice_in_two_parts(self):
        api, before = self.api(self.accountant), self.balance(self.cash)
        move = self.bill('out_invoice', self.customer, 300)
        first = self.ok(api.invoice_pay(id=move.id, journal_id=self.cash.id, amount=100, idempotency_key='pay-part-1'))
        again = self.ok(api.invoice_pay(id=move.id, journal_id=self.cash.id, amount=100, idempotency_key='pay-part-1'))
        self.assertEqual(first['id'], again['id'])
        self.assertEqual((first['kind'], first['invoice']['amount_residual'], first['invoice']['payment_state']), ('receipt', 200, 'partial'))
        self.assertEqual(self.balance(self.cash), before + 100)
        self.assertEqual(self.bad(api.invoice_pay(id=move.id, journal_id=self.cash.id, amount=200.01), 'validation_error')['field'], 'amount')
        self.ok(api.invoice_pay(id=move.id, journal_id=self.cash.id, amount=200))
        self.assertEqual((move.amount_residual, move.payment_state), (0, 'paid'))
        self.bad(api.invoice_pay(id=move.id, journal_id=self.cash.id, amount=1), 'validation_error')

    def test_21_pay_a_vendor_bill_and_read_the_receipt(self):
        api, before = self.api(self.accountant), self.balance(self.cash)
        move = self.bill('in_invoice', self.vendor, 80)
        paid = self.ok(api.invoice_pay(id=move.id, journal_id=self.cash.id, amount=80))
        self.assertEqual((paid['kind'], move.payment_state, self.balance(self.cash)), ('payment', 'paid', before - 80))
        receipt = self.ok(api.cash_read(id=paid['id']))
        self.assertEqual([i['id'] for i in receipt['invoices']], [move.id])
        self.assertTrue(receipt['amount_text'] and receipt['company']['name'])

    def test_22_who_and_what(self):
        move = self.bill('out_invoice', self.customer, 50)
        self.bad(self.api(self.sales).invoice_pay(id=move.id, journal_id=self.cash.id, amount=5), 'access_denied')
        move.button_draft()
        self.bad(self.api(self.accountant).invoice_pay(id=move.id, journal_id=self.cash.id, amount=5), 'validation_error')

    # ---- expenses made in Odoo -----------------------------------------------------------
    def test_30_expenses_made_in_odoo_and_in_the_app_are_one_list(self):
        api = self.api(self.accountant)
        mine = self.ok(api.expense_create(journal_id=self.cash.id, product_id=self.lunch.id, amount=12))
        mona = self.env['hr.employee'].create({'name': 'Mona Driver'})
        own = self.env['hr.expense'].create({
            'name': 'Taxi', 'employee_id': mona.id, 'product_id': self.lunch.id, 'payment_mode': 'own_account',
            'total_amount_currency': 35})
        rows = {r['id']: r for r in self.ok(api.expense_search(limit=200))}
        self.assertEqual((rows[mine['id']]['source'], rows[mine['id']]['employee'], rows[mine['id']]['created_by']),
                         ('app', None, self.accountant.name))
        self.assertEqual((rows[own.id]['source'], rows[own.id]['employee']['name'], rows[own.id]['journal'], rows[own.id]['state']),
                         ('odoo', 'Mona Driver', None, 'draft'))
        ids = lambda **kw: {r['id'] for r in self.ok(api.expense_search(limit=200, **kw))}
        self.assertTrue(own.id in ids(source='odoo') and mine['id'] not in ids(source='odoo'))
        self.assertTrue(mine['id'] in ids(source='app') and own.id not in ids(source='app'))
        self.assertEqual(ids(query='mona'), {own.id})
        self.assertNotIn(own.id, ids(journal_id=self.cash.id))

    # ---- current accounts of the owners --------------------------------------------------
    def owner(self):
        partner = self.env['res.partner'].create({'name': 'Owner One'})
        return self.env['account.account'].create({
            'name': 'Owner One current account', 'code': '391001', 'account_type': 'equity', 'supply_owner_id': partner.id})

    def test_40_owner_takes_money_out_and_puts_it_back(self):
        api, account = self.api(self.accountant), self.owner()
        self.ok(api.cash_entry(journal_id=self.cash.id, partner_id=self.customer.id, direction='in',
                               partner_kind='customer', amount=500))
        cash0 = self.balance(self.cash)
        args = dict(account_id=account.id, journal_id=self.cash.id, direction='out', amount=200, ref='home', idempotency_key='own-1')
        out = self.ok(api.owner_transfer(**args))
        self.assertEqual(self.ok(api.owner_transfer(**args))['id'], out['id'])
        self.assertEqual((out['kind'], out['direction'], out['state'], out['partner']['name']), ('owner', 'outbound', 'paid', 'Owner One'))
        self.assertEqual(self.balance(self.cash), cash0 - 200)
        pay = self.env['account.payment'].browse(out['id'])
        line = pay.move_id.line_ids.filtered(lambda l: l.account_id == account)
        self.assertEqual((line.debit, line.partner_id), (200, account.supply_owner_id))
        self.assertEqual(pay.move_id.line_ids.account_id, account | self.cash.default_account_id)
        self.ok(api.owner_transfer(account_id=account.id, journal_id=self.bank.id, direction='in', amount=50))
        row = next(a for a in self.ok(api.owner_accounts()) if a['id'] == account.id)
        self.assertEqual((row['put_in'], row['taken'], row['balance'], row['partner']['name']), (50, 200, -150, 'Owner One'))
        st = self.ok(api.owner_statement(id=account.id))
        self.assertEqual([l['balance'] for l in st['lines']], [-200, -150])
        self.assertEqual((st['closing'], st['lines'][0]['voucher_id'], st['lines'][0]['label']), (-150, out['id'], 'home'))
        later = self.ok(api.owner_statement(id=account.id, date_from='2999-01-01'))
        self.assertEqual((later['opening'], later['closing'], later['lines']), (-150, -150, []))
        read = self.ok(api.cash_read(id=out['id']))
        self.assertEqual((read['partner_kind'], read['balance']), ('owner', -150))
        self.assertIn(out['id'], [m['id'] for m in self.ok(api.cash_search(kind='owner'))])

    def test_41_owner_transfer_rules(self):
        api, account = self.api(self.accountant), self.owner()
        over = self.balance(self.cash) + 1
        args = dict(account_id=account.id, journal_id=self.cash.id, direction='out')
        self.assertEqual(self.bad(api.owner_transfer(amount=max(over, 1), **args), 'validation_error')['field'], 'amount')
        self.bad(api.owner_transfer(amount=0, **args), 'validation_error')
        self.bad(api.owner_transfer(**dict(args, amount=1, direction='up')), 'validation_error')
        other = self.cash.default_account_id
        self.bad(api.owner_transfer(**dict(args, amount=1, account_id=other.id)), 'validation_error')
        self.bad(api.owner_statement(id=other.id), 'validation_error')
        for user in (self.keeper, self.sales):
            self.bad(self.api(user).owner_transfer(amount=1, **args), 'access_denied')
            self.bad(self.api(user).owner_accounts(), 'access_denied')
        with self.assertRaises(ValidationError):
            self.cash.default_account_id.supply_owner_id = account.supply_owner_id

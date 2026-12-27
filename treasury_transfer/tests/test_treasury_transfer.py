from odoo.exceptions import AccessError, UserError, ValidationError
from odoo.tests import tagged, new_test_user, Form

from odoo.addons.supply_api.tests.test_api import ApiCase


@tagged('post_install', '-at_install')
class TestTreasuryTransfer(ApiCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        Journal = cls.env['account.journal']
        cls.cash = Journal.create({'name': 'Drawer', 'type': 'cash', 'code': 'TTC'})
        cls.safe = Journal.create({'name': 'Safe', 'type': 'cash', 'code': 'TTS'})
        cls.bank = Journal.create({'name': 'Our bank', 'type': 'bank', 'code': 'TTB'})
        cls.clerk = new_test_user(cls.env, 'tt_clerk', groups='account.group_account_user')
        cls.boss = new_test_user(cls.env, 'tt_boss', groups='account.group_account_manager,account.group_account_user')
        cls.keeper_user = new_test_user(cls.env, 'tt_keeper', groups='base.group_user')
        cls.env['account.bank.statement.line'].create({
            'journal_id': cls.cash.id, 'date': '2026-01-01', 'payment_ref': 'opening', 'amount': 1000})

    def balance(self, journal):
        return self.env['supply.api']._cash_balance(journal)

    def transfer(self, amount=300, source=None, target=None, user=None, **vals):
        return self.env['treasury.transfer'].with_user(user or self.clerk).create(dict(
            {'source_id': (source or self.cash).id, 'target_id': (target or self.safe).id, 'amount': amount}, **vals))

    def test_01_confirm_moves_the_money_once(self):
        t = self.transfer(memo='daily close')
        self.assertEqual((t.source_balance, t.source_after, t.target_after), (1000, 700, 300))
        t.action_confirm()
        self.assertEqual((self.balance(self.cash), self.balance(self.safe)), (700, 300))
        self.assertRegex(t.name, r'^TRF/\d{4}/\d{5}$')
        self.assertEqual((t.state, t.confirmed_by), ('posted', self.clerk.name))
        self.assertEqual((t.source_balance, t.source_after), (1000, 700), "as they were at that moment")
        moves = (t.out_payment_id | t.in_payment_id).move_id
        self.assertEqual(moves.mapped('state'), ['posted', 'posted'])
        transit = moves.line_ids.filtered(lambda l: l.account_id == self.env.company.transfer_account_id)
        self.assertEqual((sum(transit.mapped('balance')), len(transit)), (0, 2))
        if self.env.company.transfer_account_id.reconcile:
            self.assertTrue(all(transit.mapped('reconciled')))
        with self.assertRaises(UserError):
            t.action_confirm()
        self.assertEqual(self.balance(self.cash), 700)

    def test_02_rules(self):
        for bad in ({'amount': 0}, {'amount': -5}, {'target': self.cash},
                    {'source': self.env['account.journal'].search([('type', '=', 'sale')], limit=1)}):
            with self.assertRaises(ValidationError):
                self.transfer(**bad)
        t = self.transfer(amount=1000.01)
        self.assertEqual(t.shortage, 'cash')
        with self.assertRaises(ValidationError):
            t.action_confirm()
        self.assertFalse(t.out_payment_id)
        self.transfer(amount=1000).action_confirm()
        self.assertEqual(self.balance(self.cash), 0)

    def test_03_a_bank_may_go_below_what_odoo_knows(self):
        t = self.transfer(amount=50, source=self.bank)
        self.assertEqual(t.shortage, 'bank')
        t.action_confirm()
        self.assertEqual(self.balance(self.bank), -50)

    def test_04_cancel_is_for_the_manager_and_undoes_both(self):
        t = self.transfer()
        t.action_confirm()
        with self.assertRaises(UserError):
            t.action_cancel()
        t.with_user(self.boss).action_cancel()
        self.assertEqual((t.state, self.balance(self.cash), self.balance(self.safe)), ('cancelled', 1000, 0))
        with self.assertRaises(UserError):
            t.with_user(self.boss).action_cancel()

    def test_05_one_side_is_never_undone_alone(self):
        t = self.transfer()
        t.action_confirm()
        for pay in t.out_payment_id | t.in_payment_id:
            boss = pay.with_user(self.boss)
            for undo in (boss.action_draft, boss.action_cancel, boss.move_id.button_draft, boss.move_id.button_cancel,
                         boss.move_id._reverse_moves):
                with self.assertRaises(UserError), self.env.cr.savepoint():
                    undo()
        self.assertEqual((self.balance(self.cash), self.balance(self.safe)), (700, 300))

    def test_06_a_confirmed_transfer_is_frozen(self):
        t = self.transfer()
        for vals in ({'state': 'posted'}, {'name': 'X'}):
            with self.assertRaises(UserError):
                t.write(vals)
        self.assertEqual(self.transfer(state='posted').state, 'draft')
        t.action_confirm()
        for vals in ({'amount': 1}, {'date': '2026-01-01'}, {'target_id': self.bank.id}):
            with self.assertRaises(UserError):
                t.write(vals)
        with self.assertRaises(UserError):
            t.unlink()
        self.transfer().unlink()

    def test_07_who_sees_it(self):
        with self.assertRaises(AccessError):
            self.transfer(user=self.keeper_user)
        with self.assertRaises(AccessError):
            self.transfer().with_user(self.keeper_user).read(['amount'])
        menus = self.env['ir.ui.menu'].with_user(self.keeper_user).load_menus(False)
        self.assertNotIn(self.env.ref('treasury_transfer.menu_treasury_transfer').id, menus)

    def test_08_the_app_files_the_same_document(self):
        api = self.api(self.accountant)
        data = self.ok(api.cash_transfer(from_journal_id=self.cash.id, to_journal_id=self.safe.id, amount=120, ref='x',
                                         idempotency_key='tt-1'))
        again = self.ok(api.cash_transfer(from_journal_id=self.cash.id, to_journal_id=self.safe.id, amount=120, ref='x',
                                          idempotency_key='tt-1'))
        self.assertEqual(data['id'], again['id'])
        t = self.env['treasury.transfer'].search([('out_payment_id', '=', data['id'])])
        self.assertEqual((len(t), t.state, t.amount, t.memo, t.confirmed_by), (1, 'posted', 120, 'x', self.accountant.name))
        self.bad(api.cash_transfer(from_journal_id=self.cash.id, to_journal_id=self.safe.id, amount=5000), 'validation_error')
        self.assertEqual((self.balance(self.cash), self.balance(self.safe)), (880, 120))
        self.assertFalse(self.env['treasury.transfer'].search([('amount', '=', 5000)]))

    def test_09_past_transfers_are_filed_once(self):
        out = self.env['supply.api']._cash_transfer_payments(self.cash, self.safe, 10, '2026-02-01', 'old')
        Transfer = self.env['treasury.transfer']
        Transfer._file_payments(out)
        Transfer._file_payments(out)
        t = Transfer.search([('out_payment_id', '=', out.id)])
        self.assertEqual((len(t), t.state, t.source_id, t.target_id, t.balances_known), (1, 'posted', self.cash, self.safe, False))
        self.assertEqual(self.balance(self.cash), 990)

    def test_10_screen_and_receipt(self):
        form = Form(self.env['treasury.transfer'].with_user(self.clerk))
        form.source_id, form.target_id, form.amount = self.cash, self.safe, 40
        self.assertEqual((form.source_after, form.target_after), (960, 40))
        t = form.save()
        t.action_confirm()
        html = self.env['ir.actions.report']._render_qweb_html('treasury_transfer.report_treasury_transfer', t.ids)[0].decode()
        for text in (t.name, 'Drawer', 'Safe', self.clerk.name):
            self.assertIn(text, html)

    def test_11_counted_cash_moves_even_above_the_records(self):
        self.transfer(amount=1100).with_context(treasury_cash_counted=True).action_confirm()
        self.assertEqual(self.balance(self.cash), -100)

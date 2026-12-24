import uuid
from datetime import timedelta

from odoo import fields
from odoo.tests import tagged

from odoo.addons.supply_api.tests.test_api import ApiCase


@tagged('post_install', '-at_install')
class TestSupplyVan(ApiCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.wh = cls.env['stock.warehouse'].create({'name': 'Van One', 'code': 'VAN1'})
        cls.main = cls.env['account.journal'].create({'name': 'Main box', 'type': 'cash', 'code': 'MBX9'})
        cls.van = cls.env['supply.van'].browse(cls.env['supply.api'].with_user(cls.service).with_context(
            ext_user_id=cls.boss.id).van_save(values={
                'name': 'Van One', 'warehouse_id': cls.wh.id, 'ext_user_id': cls.sales.id,
                'route': [{'partner_id': cls.customer.id, 'days': ''}]})['data']['id'])
        cls.item = cls.env['product.product'].create(
            {'name': 'Van Item', 'type': 'consu', 'is_storable': True, 'list_price': 50, 'invoice_policy': 'order'})
        cls.env['stock.quant']._update_available_quantity(cls.item, cls.wh.lot_stock_id, 10)

    def key(self):
        return uuid.uuid4().hex

    def sell(self, qty=2, paid=0, key=None, **kw):
        line = {'product_id': self.item.id, 'quantity': qty, 'price_unit': 50}
        return self.api(self.sales).van_sale(key=key or self.key(), partner_id=self.customer.id, lines=[line], paid=paid, **kw)

    def stock(self):
        return self.item.with_context(warehouse_id=self.wh.id).qty_available

    def cash(self):
        return self.env['supply.api']._cash_balance(self.van.journal_id)

    def test_01_pack(self):
        pack = self.ok(self.api(self.sales).van_pack())
        self.assertEqual(pack['van']['id'], self.van.id)
        item = next(p for p in pack['products'] if p['id'] == self.item.id)
        self.assertEqual((item['on_hand'], item['price']), (10, 50))
        self.assertEqual(pack['route'], [{'partner_id': self.customer.id, 'days': ''}])
        self.assertIn(self.customer.id, [c['id'] for c in pack['customers']])
        self.bad(self.api(self.keeper).van_pack(), 'access_denied')
        self.bad(self.api(self.boss).van_pack(), 'not_found')  # nobody works on a van that is not theirs

    def test_02_sale_delivers_invoices_and_collects(self):
        data = self.ok(self.sell(qty=2, paid=60))
        order = self.env['sale.order'].browse(data['sale']['id'])
        invoice = order.invoice_ids
        self.assertEqual((order.warehouse_id, order.picking_ids.mapped('state')), (self.wh, ['done']))
        self.assertEqual((invoice.state, invoice.amount_total, invoice.amount_residual), ('posted', 100, 40))
        self.assertEqual((self.stock(), self.cash()), (8, 60))
        self.assertEqual((data['amount_sale'], data['amount_paid'], data['notice']), (100, 60, ''))

    def test_03_the_same_key_does_nothing_twice(self):
        key = self.key()
        first = self.ok(self.sell(paid=100, key=key))
        self.env['supply.api.request'].search([]).unlink()  # the short-lived answers are gone after a week
        again = self.ok(self.sell(paid=100, key=key))
        self.assertEqual(first, again)
        self.assertEqual((self.stock(), self.cash()), (8, 100))

    def test_04_goods_already_handed_over_are_never_refused(self):
        data = self.ok(self.sell(qty=15, paid=1000))  # Odoo knew of 10 only, and he took more than the total
        self.assertEqual(self.stock(), -5)
        invoice = self.env['account.move'].browse(data['invoice']['id'])
        self.assertEqual((invoice.amount_residual, self.cash()), (0, 1000))
        account = self.env['supply.api']._partner_account(self.customer, 'customer')[self.customer.id]
        self.assertEqual(account['balance'], -250)

    def test_05_sent_late_keeps_its_own_day(self):
        moment = fields.Datetime.now() - timedelta(days=3)
        data = self.ok(self.sell(paid=100, done_at=moment.strftime('%Y-%m-%dT%H:%M:%S.000Z')))
        order = self.env['sale.order'].browse(data['sale']['id'])
        self.assertEqual(order.date_order.date(), moment.date())
        self.assertEqual(order.invoice_ids.invoice_date, moment.date())
        self.assertEqual(self.env['account.payment'].browse(data['payment']['id']).date, moment.date())

    def test_06_collect(self):
        invoice = self.ok(self.sell(qty=2))['invoice']
        move = self.env['account.move'].browse(invoice['id'])
        api = self.api(self.sales)
        self.ok(api.van_collect(key=self.key(), partner_id=self.customer.id, amount=70, invoice_id=move.id))
        self.assertEqual(move.amount_residual, 30)
        self.ok(api.van_collect(key=self.key(), partner_id=self.customer.id, amount=50, invoice_id=move.id))
        self.assertEqual(move.amount_residual, 0)
        late = self.ok(api.van_collect(key=self.key(), partner_id=self.customer.id, amount=10, invoice_id=move.id))
        self.assertTrue(late['notice'])  # paid meanwhile: kept on the account, not lost
        self.assertEqual(self.cash(), 130)
        other = self.env['res.partner'].create({'name': 'Other'})
        self.bad(api.van_collect(key=self.key(), partner_id=other.id, amount=10, invoice_id=move.id), 'validation_error')
        self.bad(api.van_collect(key=self.key(), partner_id=self.customer.id, amount=0), 'validation_error')

    def test_07_visit_without_an_order(self):
        data = self.ok(self.api(self.sales).van_visit(key=self.key(), partner_id=self.customer.id, result='closed', note='x'))
        self.assertEqual((data['result'], data['note']), ('closed', 'x'))
        self.bad(self.api(self.sales).van_visit(key=self.key(), partner_id=self.customer.id, result='sale'), 'validation_error')
        van = self.ok(self.api(self.boss).van_list())
        row = next(v for v in van if v['id'] == self.van.id)
        self.assertEqual((row['today']['planned'], row['today']['visited']), (1, 1))

    def test_08_closing(self):
        self.ok(self.sell(qty=2, paid=100))
        api, boss = self.api(self.sales), self.api(self.boss)
        close = self.ok(api.van_close_submit(counted_cash=90, stock=[{'product_id': self.item.id, 'counted': 7}]))
        self.assertEqual((close['expected_cash'], close['cash_difference'], close['sale_total']), (100, -10, 100))
        self.assertEqual((close['lines'][0]['expected'], close['lines'][0]['difference']), (8, -1))
        self.assertEqual((self.cash(), self.stock()), (100, 8))  # nothing moves before it is accepted
        self.bad(api.van_close_submit(counted_cash=90), 'user_error')
        self.bad(api.van_close_accept(id=close['id'], to_journal_id=self.main.id), 'access_denied')
        self.bad(boss.van_close_accept(id=close['id']), 'validation_error')
        self.ok(boss.van_close_accept(id=close['id'], to_journal_id=self.main.id))
        self.assertEqual((self.cash(), self.env['supply.api']._cash_balance(self.main)), (10, 90))
        self.bad(boss.van_close_accept(id=close['id'], to_journal_id=self.main.id), 'nothing_to_do')
        again = self.ok(api.van_close_submit(counted_cash=10))
        self.assertEqual((again['expected_cash'], again['sale_count']), (10, 0))
        self.ok(boss.van_close_reject(id=again['id']))
        self.ok(api.van_close_submit(counted_cash=10))

    def test_09_vans_are_not_shared(self):
        boss = self.api(self.boss)
        self.bad(boss.van_save(values={'name': 'Two', 'warehouse_id': self.wh.id}), 'validation_error')
        self.bad(self.api(self.sales).van_save(values={'name': 'Two'}), 'access_denied')
        wh = self.env['stock.warehouse'].create({'name': 'Van Two', 'code': 'VAN2'})
        self.bad(boss.van_save(values={'name': 'Two', 'warehouse_id': wh.id, 'ext_user_id': self.sales.id}), 'validation_error')
        self.bad(boss.van_save(values={'route': [{'partner_id': self.customer.id, 'days': '9'}]}, id=self.van.id), 'validation_error')
        two = self.ok(boss.van_save(values={'name': 'Two', 'warehouse_id': wh.id, 'ext_user_id': self.boss.id}))
        self.assertNotEqual(two['journal']['id'], self.van.journal_id.id)
        error = self.bad(self.api(self.boss).van_visit(key='shared-key-1', partner_id=0, result='closed'), 'not_found')
        self.assertTrue(error)

    def test_10_lots_odoo_does_not_know_wait_for_the_warehouse(self):
        lotted = self.env['product.product'].create(
            {'name': 'Lotted', 'type': 'consu', 'is_storable': True, 'tracking': 'lot', 'invoice_policy': 'order'})
        data = self.ok(self.api(self.sales).van_sale(
            key=self.key(), partner_id=self.customer.id, lines=[{'product_id': lotted.id, 'quantity': 1, 'price_unit': 5}], paid=5))
        self.assertTrue(data['notice'])
        self.assertEqual(self.cash(), 5)

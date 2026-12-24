from datetime import timedelta

from odoo import fields
from odoo.tests import tagged

from .test_api import ApiCase


@tagged('post_install', '-at_install')
class TestPartnersAndStock(ApiCase):
    """v6: the customer in one place, the stock screen, starting an order from an old one."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.buyer = cls.env['res.partner'].create({'name': 'Zed Trading', 'customer_rank': 1})
        cls.branch = cls.env['res.partner'].create({'name': 'Zed Branch', 'parent_id': cls.buyer.id})

    def invoice(self, amount, days_late, partner=None):
        day = fields.Date.context_today(self.buyer) - timedelta(days=days_late)
        move = self.env['account.move'].create({
            'move_type': 'out_invoice', 'partner_id': (partner or self.buyer).id, 'invoice_date': day, 'invoice_date_due': day,
            'invoice_payment_term_id': False,
            'invoice_line_ids': [(0, 0, {'name': 'x', 'quantity': 1, 'price_unit': amount, 'tax_ids': [(5, 0, 0)]})]})
        move.action_post()
        return move

    def test_01_status_counts_what_is_late(self):
        api = self.api(self.sales)
        clean = self.ok(api.partner_status(partner_id=self.buyer.id))
        self.assertEqual((clean['balance'], clean['overdue'], clean['overdue_days'], clean['credit_limit']), (0, 0, 0, 0))
        self.invoice(100, 10)
        self.invoice(40, 3, self.branch)
        self.invoice(500, 0)
        now = self.ok(api.partner_status(partner_id=self.branch.id))  # a branch stands for its company
        self.assertEqual((now['id'], now['balance'], now['overdue'], now['overdue_days']), (self.buyer.id, 640, 140, 10))

    def test_02_money_on_account_is_not_late(self):
        self.invoice(100, 10)
        refund = self.env['account.move'].create({
            'move_type': 'out_refund', 'partner_id': self.buyer.id,
            'invoice_line_ids': [(0, 0, {'name': 'x', 'quantity': 1, 'price_unit': 70, 'tax_ids': [(5, 0, 0)]})]})
        refund.action_post()
        now = self.ok(self.api(self.sales).partner_status(partner_id=self.buyer.id))
        self.assertEqual((now['balance'], now['overdue']), (30, 30))

    def test_03_search_and_late_only(self):
        api = self.api(self.accountant)
        self.assertEqual([r['name'] for r in self.ok(api.partner_search(query='zed'))], ['Zed Trading'])
        self.assertEqual(self.ok(api.partner_search(query='zed', late=True)), [])
        self.invoice(100, 10)
        [row] = self.ok(api.partner_search(query='zed', late=True))
        self.assertEqual((row['id'], row['overdue']), (self.buyer.id, 100))

    def test_04_phone_and_limit(self):
        done = self.ok(self.api(self.accountant).partner_update(partner_id=self.buyer.id, values={'phone': ' 01001234567 ', 'credit_limit': 1000}))
        self.assertEqual((done['phone'], done['credit_limit']), ('01001234567', 1000))
        self.assertEqual(self.ok(self.api(self.sales).partner_status(partner_id=self.buyer.id))['credit_limit'], 1000)
        self.bad(self.api(self.accountant).partner_update(partner_id=self.buyer.id, values={'credit_limit': -5}), 'validation_error')
        self.bad(self.api(self.accountant).partner_update(partner_id=self.buyer.id, values={'name': 'x'}), 'validation_error')
        self.bad(self.api(self.keeper).partner_update(partner_id=self.buyer.id, values={'phone': '1'}), 'access_denied')

    def supply(self, lines, partner=None):
        data = self.ok(self.api(self.boss).order_create(partner_id=(partner or self.buyer).id, order_type='sale', warehouse_id=self.wh.id, lines=lines))
        return self.ok(self.api(self.boss).order_action(id=data['id'], action='confirm'))

    def test_05_profile_knows_the_last_price(self):
        self.supply([{'product_id': self.chips_hot.id, 'qty_requested': 5, 'price_unit': 9}])
        last = self.supply([{'product_id': self.chips_hot.id, 'qty_requested': 7, 'price_unit': 11}])
        self.env['supply.order'].browse(last['id']).date_order = fields.Datetime.now() + timedelta(minutes=5)
        profile = self.ok(self.api(self.boss).partner_profile(partner_id=self.buyer.id))
        [item] = profile['items']
        self.assertEqual((item['orders'], item['quantity'], item['last_price']), (2, 12, 11))
        self.assertEqual([o['id'] for o in profile['supply_orders']][0], last['id'])
        self.assertIsNone(profile['last_payment'])
        self.ok(self.api(self.boss).partner_profile(partner_id=self.vendor.id, kind='vendor'))

    def test_06_template_is_the_last_order(self):
        api = self.api(self.boss)
        self.assertIsNone(self.ok(api.order_template(source='supply', kind='sale', partner_id=self.buyer.id)))
        order = self.supply([{'product_id': self.chips_hot.id, 'qty_requested': 5, 'price_unit': 9},
                             {'product_id': self.chips_hot.id, 'qty_requested': 2, 'price_unit': 9}])
        for how in ({'partner_id': self.buyer.id}, {'order_id': order['id']}):
            got = self.ok(api.order_template(source='supply', kind='sale', **how))
            [line] = got['lines']
            self.assertEqual((got['order']['id'], line['quantity'], line['product']['id'], got['warehouse_id']),
                             (order['id'], 7, self.chips_hot.id, self.wh.id))
            self.assertNotIn('price_unit', line)
        trade = self.ok(api.trade_create(kind='sale', partner_id=self.buyer.id, warehouse_id=self.wh.id, lines=[
            {'product_id': self.chips_hot.id, 'quantity': 3, 'price_unit': 50}]))
        self.assertEqual(self.ok(api.order_template(source='trade', kind='sale', partner_id=self.buyer.id))['order']['id'], trade['id'])
        self.chips_hot.active = False
        self.assertEqual(len(self.ok(api.order_template(source='supply', kind='sale', partner_id=self.buyer.id))['skipped']), 2)

    def test_07_stock_per_warehouse(self):
        api = self.api(self.keeper)
        item = self.env['product.product'].create({'name': 'Zz Stock Item', 'type': 'consu', 'is_storable': True, 'standard_price': 4})
        find = lambda **kw: api.stock_search(query='Zz Stock Item', **kw)
        [row] = self.ok(find())
        self.assertEqual((row['on_hand'], row['value'], row['warehouses']), (0, 0, []))
        self.env['stock.quant']._update_available_quantity(item, self.wh.lot_stock_id, 10)
        got = find()
        [row] = self.ok(got)
        self.assertEqual((row['on_hand'], row['free'], row['value'], row['warehouses'][0]['id']), (10, 10, 40, self.wh.id))
        self.assertEqual((got['counts'], got['value_total']), ({'all': 1, 'low': 0, 'negative': 0, 'slow': 1}, 40))
        self.env['stock.warehouse.orderpoint'].create({'product_id': item.id, 'warehouse_id': self.wh.id,
                                                       'location_id': self.wh.lot_stock_id.id, 'product_min_qty': 20, 'product_max_qty': 30})
        self.assertEqual(len(self.ok(find(view='low'))), 1)
        self.env['stock.quant']._update_available_quantity(item, self.wh.lot_stock_id, -15)
        self.assertEqual(len(self.ok(find(view='negative'))), 1)
        self.assertEqual(self.ok(find(view='slow')), [])
        self.bad(find(view='odd'), 'validation_error')

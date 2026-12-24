from odoo.tests import tagged

from .test_api import ApiCase


@tagged('post_install', '-at_install')
class TestListsAndDashboard(ApiCase):
    """v5: every list takes a period and an order; the dashboard covers plain orders and invoices too."""

    def order(self, price, date):
        data = self.ok(self.api(self.boss).order_create(partner_id=self.customer.id, order_type='sale', warehouse_id=self.wh.id, lines=[
            {'product_id': self.chips_hot.id, 'qty_requested': 1, 'price_unit': price}]))
        self.env['supply.order'].browse(data['id']).date_order = date
        return data['id']

    def test_01_a_day_is_the_callers_day(self):
        # 22:30 UTC on the 9th is already the 10th in Cairo (+2 in January)
        late = self.order(10, '2031-01-09 22:30:00')
        early = self.order(30, '2031-01-09 21:30:00')
        api = self.api(self.boss).with_context(tz='Africa/Cairo')
        ids = lambda **kw: [o['id'] for o in self.ok(api.order_search(**kw))]
        self.assertEqual(ids(date_from='2031-01-10', date_to='2031-01-10'), [late])
        self.assertEqual(ids(date_from='2031-01-09', date_to='2031-01-09'), [early])
        window = {'date_from': '2031-01-01', 'date_to': '2031-01-31'}
        self.assertEqual(ids(**window), [late, early])
        self.assertEqual(ids(sort='old', **window), [early, late])
        self.assertEqual(ids(sort='high', **window), [early, late])
        self.assertEqual(ids(sort='low', **window), [late, early])

    def test_02_wrong_values_are_refused(self):
        api = self.api(self.boss)
        self.assertEqual(self.bad(api.order_search(date_from='yesterday'), 'validation_error')['field'], 'date_from')
        self.assertEqual(self.bad(api.order_search(sort='id; drop'), 'validation_error')['field'], 'sort')

    def test_03_every_list_takes_them(self):
        api, window = self.api(self.boss), {'date_from': '2031-02-01', 'date_to': '2031-02-02'}
        for sort in ('new', 'old', 'partner'):
            for call in (lambda **kw: api.trade_search(kind='sale', **kw), lambda **kw: api.trade_search(kind='purchase', **kw),
                         api.invoice_search, api.picking_search):
                self.assertEqual(self.ok(call(sort=sort, **window)), [])
        self.assertEqual(self.ok(api.invoice_search(overdue=True, **window)), [])

    def test_04_dashboard_sections(self):
        api = self.api(self.boss)
        want = ['sales', 'purchases', 'customer_invoices', 'vendor_invoices']
        before = self.ok(api.dashboard(sections=want))
        self.assertNotIn('orders', before)
        order = self.ok(api.trade_create(kind='sale', partner_id=self.customer.id, warehouse_id=self.wh.id, lines=[
            {'product_id': self.chips_hot.id, 'quantity': 2, 'price_unit': 50}]))
        after = self.ok(api.dashboard(sections=want))
        self.assertEqual(after['sales']['to_confirm'], before['sales']['to_confirm'] + 1)
        self.env['sale.order'].browse(order['id']).action_confirm()
        done = self.ok(api.dashboard(sections=want))
        self.assertEqual(done['sales']['to_confirm'], before['sales']['to_confirm'])
        self.assertEqual(done['sales']['orders']['value'], before['sales']['orders']['value'] + 1)
        self.assertAlmostEqual(done['sales']['value']['value'] - before['sales']['value']['value'], 100, 2)

    def test_05_a_draft_invoice_without_a_partner(self):
        move = self.env['account.move'].create({'move_type': 'out_invoice', 'invoice_date': '2031-03-01'})
        [row] = self.ok(self.api(self.boss).invoice_search(date_from='2031-03-01', date_to='2031-03-01'))
        self.assertEqual((row['id'], row['partner']['name']), (move.id, ''))

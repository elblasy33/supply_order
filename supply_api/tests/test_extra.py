from odoo.tests import tagged

from .test_api import ApiCase


@tagged('post_install', '-at_install')
class TestSupplyApiExtra(ApiCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.vat = cls.env['account.tax'].create({'name': 'VAT 14', 'amount': 14, 'type_tax_use': 'sale'})
        cls.chips_hot.taxes_id = cls.vat

    def settings(self, **values):
        self.ok(self.api(self.boss).workflow_settings_save(values=values))

    # taxes switch -------------------------------------------------------------------
    def test_01_orders_are_without_taxes_unless_switched(self):
        order = self.make_order()
        self.assertFalse(order['with_taxes'])
        self.assertEqual((order['lines'][0]['taxes'], order['amount_total']), ([], 100))
        data = self.ok(self.api(self.sales).order_set_taxes(id=order['id'], with_taxes=True))
        self.assertEqual((data['lines'][0]['taxes'], data['amount_total']), (['VAT 14'], 114))
        self.ok(self.api(self.sales).order_action(id=order['id'], action='create_sale_order'))
        self.bad(self.api(self.sales).order_set_taxes(id=order['id'], with_taxes=False), 'user_error')
        self.assertNotIn('set_taxes', self.ok(self.api().order_read(id=order['id']))['allowed_actions'])

    def test_02_with_taxes_at_creation(self):
        data = self.ok(self.api(self.sales).order_create(
            partner_id=self.customer.id, order_type='sale', with_taxes=True,
            lines=[{'product_id': self.chips_hot.id, 'qty_requested': 1, 'price_unit': 100}]))
        self.assertEqual(data['amount_total'], 114)

    # search ---------------------------------------------------------------------------
    def test_03_search_finds_names_in_every_language_and_arabic_variants(self):
        self.env['res.lang']._activate_lang('ar_001')
        self.chips_hot.with_context(lang='ar_001').name = 'شيبس حار زقزوقي'  # a name no real database has
        api = self.api(self.sales)
        found = self.ok(api.with_context(lang='en_US').lookup(kind='product', query='زقزوقى'))
        self.assertIn(self.chips_hot.id, [p['id'] for p in found])
        found = self.ok(api.with_context(lang='ar_001').lookup(kind='product', query=self.chips_hot.with_context(lang='en_US').name))
        self.assertIn(self.chips_hot.id, [p['id'] for p in found])
        ahmed = self.env['res.partner'].create({'name': 'أحمد للتجارة'})
        found = self.ok(api.lookup(kind='partner', query='احمد'))
        self.assertIn(ahmed.id, [p['id'] for p in found])
        self.assertTrue(self.ok(api.lookup(kind='product', query='')), "an empty query lists items")
        self.assertEqual(self.ok(api.lookup(kind='product', query='%زقز%')), [], "typed wildcards are literal")

    # units ----------------------------------------------------------------------------
    def test_04_items_carry_their_units_and_lines_can_change_unit(self):
        unit = self.chips_hot.uom_id
        box = self.env['uom.uom'].create({'name': 'Box of 12', 'relative_factor': 12, 'relative_uom_id': unit.id})
        self.chips_hot.uom_ids = box
        product = self.ok(self.api(self.sales).lookup(kind='product', query='Chips Hot'))[0]
        ratios = {u['id']: u['ratio'] for u in product['uoms']}
        self.assertEqual((product['uom_id'], ratios[unit.id], ratios[box.id]), (unit.id, 1, 12))
        order = self.make_order(qty=2)
        line = order['lines'][0]
        data = self.ok(self.api(self.sales).line_update(line_id=line['id'], values={'uom_id': box.id, 'price_unit': 120}))
        self.assertEqual((data['lines'][0]['uom_id'], data['amount_untaxed']), (box.id, 240))

    def test_04b_only_the_units_set_on_the_item_are_offered(self):
        unit = self.chips_hot.uom_id
        make = lambda name, n: self.env['uom.uom'].create({'name': name, 'relative_factor': n, 'relative_uom_id': unit.id})
        mine, other, bought = make('Mine 6', 6), make('Someone else 24', 24), make('Vendor 48', 48)
        self.chips_hot.uom_ids = mine
        self.env['product.supplierinfo'].create({
            'partner_id': self.vendor.id, 'product_tmpl_id': self.chips_hot.product_tmpl_id.id, 'uom_id': bought.id, 'price': 1})
        api = self.api(self.sales)
        ids = lambda product: {u['id'] for u in product['uoms']}
        self.assertEqual(ids(self.ok(api.lookup(kind='product', query='Chips Hot'))[0]), {unit.id, mine.id})
        self.assertEqual(ids(self.ok(api.lookup(kind='product', query='Chips Hot', role='vendor'))[0]),
                         {unit.id, mine.id, bought.id})
        # a line that already uses another unit keeps showing it
        order = self.make_order(qty=2)
        self.env['supply.order.line'].browse(order['lines'][0]['id']).uom_id = other
        self.assertIn(other.id, ids(self.ok(api.order_read(id=order['id']))['lines'][0]['product']))

    # automatic delivery / invoice and returns -------------------------------------------
    def test_05_auto_delivery_and_invoice_then_return_with_credit_note(self):
        self.settings(auto_delivery=True, auto_invoice=True, auto_post_invoice=True)
        order = self.make_order(confirm=True, qty=10)
        self.assertEqual((order['lines'][0]['qty_done'], order['lines'][0]['qty_invoiced']), (10, 10))
        record = self.env['supply.order'].browse(order['id'])
        self.assertEqual(record.invoice_ids.state, 'posted')
        self.assertIn('return', self.ok(self.api(self.keeper).order_read(id=order['id']))['allowed_actions'])
        self.assertNotIn('return', order['allowed_actions'], "sales may not return")
        data = self.ok(self.api(self.keeper).order_return(
            id=order['id'], lines=[{'line_id': order['lines'][0]['id'], 'quantity': 4}]))
        self.assertEqual(data['lines'][0]['qty_done'], 6)
        self.assertEqual(data['lines'][0]['qty_invoiced'], 6, "the credit note was made and posted")
        self.assertIn('out_refund', record.invoice_ids.mapped('move_type'))
        self.bad(self.api(self.keeper).order_return(
            id=order['id'], lines=[{'line_id': order['lines'][0]['id'], 'quantity': 99}]), 'user_error')

    def test_06_without_settings_confirmation_only_confirms(self):
        order = self.make_order(confirm=True)
        self.assertEqual(order['lines'][0]['qty_done'], 0)
        self.assertFalse(self.ok(self.api().workflow_settings())['auto_delivery'])
        self.bad(self.api(self.sales).workflow_settings_save(values={'auto_delivery': True}), 'access_denied')

    def test_07_short_stock_leaves_the_delivery_for_the_warehouse(self):
        self.settings(auto_delivery=True)
        order = self.make_order(confirm=True, qty=100000)
        self.assertEqual(order['lines'][0]['qty_done'], 0)
        self.assertEqual(len(self.env['supply.order'].browse(order['id']).picking_ids), 1)

    def test_08_credit_note_action_after_a_manual_return(self):
        order = self.make_order(confirm=True, qty=10)
        moved = self.ok(self.api(self.keeper).order_action(id=order['id'], action='prepare_transfer'))
        pid = moved['created']['id']
        mid = self.ok(self.api().picking_read(id=pid))['moves'][0]['id']
        self.ok(self.api(self.keeper).picking_save(id=pid, lines=[{'move_id': mid, 'quantity': 10}]))
        self.ok(self.api(self.keeper).picking_validate(id=pid))
        self.ok(self.api(self.accountant).order_action(id=order['id'], action='create_invoice'))
        self.ok(self.api(self.keeper).order_return(id=order['id'], lines=[{'line_id': order['lines'][0]['id'], 'quantity': 3}]))
        data = self.ok(self.api(self.accountant).order_action(id=order['id'], action='create_credit_note'))
        self.assertEqual(data['created']['model'], 'account.move')
        self.assertEqual(data['lines'][0]['qty_invoiced'], 7)

    # item history ----------------------------------------------------------------------
    def test_09_product_insight_shows_cost_and_last_purchase_prices(self):
        po = self.env['purchase.order'].create({'partner_id': self.vendor.id, 'order_line': [
            (0, 0, {'product_id': self.chips_hot.id, 'product_qty': 5, 'price_unit': 7.5})]})
        po.button_confirm()
        data = self.ok(self.api(self.sales).product_insight(product_id=self.chips_hot.id, partner_id=self.vendor.id))
        self.assertEqual(data['cost'], 6)
        last = data['purchase_history'][0]
        self.assertEqual((last['price_unit'], last['partner']['id'], last['same_partner']), (7.5, self.vendor.id, True))

    # transfers between warehouses --------------------------------------------------------
    def test_10_transfer_between_warehouses(self):
        second = self.env['stock.warehouse'].create({'name': 'Branch', 'code': 'BR2'})
        whs = {w['id'] for w in self.ok(self.api(self.keeper).warehouse_list())}
        self.assertTrue({self.wh.id, second.id} <= whs)
        api = self.api(self.keeper)
        data = self.ok(api.transfer_create(from_warehouse_id=self.wh.id, to_warehouse_id=second.id,
                                           lines=[{'product_id': self.chips_hot.id, 'quantity': 8}]))
        self.assertEqual((data['kind'], data['from']['warehouse'], data['to']['warehouse']),
                         ('internal', self.wh.name, 'Branch'))
        listed = api.picking_search(kind='internal')
        self.assertIn(data['id'], [p['id'] for p in listed['data']])
        mid = self.ok(api.picking_read(id=data['id']))['moves'][0]['id']
        self.ok(api.picking_save(id=data['id'], lines=[{'move_id': mid, 'quantity': 8}]))
        self.assertEqual(self.ok(api.picking_validate(id=data['id']))['state'], 'done')
        self.assertEqual(self.chips_hot.with_context(warehouse_id=second.id).qty_available, 8)
        self.bad(api.transfer_create(from_warehouse_id=self.wh.id, to_warehouse_id=self.wh.id,
                                     lines=[{'product_id': self.chips_hot.id, 'quantity': 1}]), 'validation_error')
        self.bad(self.api(self.sales).transfer_create(from_warehouse_id=self.wh.id, to_warehouse_id=second.id,
                                                      lines=[{'product_id': self.chips_hot.id, 'quantity': 1}]),
                 'access_denied')

    # invoices -----------------------------------------------------------------------------
    def test_11_invoices_can_be_listed_and_read(self):
        self.settings(auto_delivery=True, auto_invoice=True)
        order = self.make_order(confirm=True, qty=3)
        invoice = self.env['supply.order'].browse(order['id']).invoice_ids
        listed = self.api(self.accountant).invoice_search(kind='customer', partner_id=self.customer.id)
        self.assertIn(invoice.id, [i['id'] for i in listed['data']])
        data = self.ok(self.api(self.accountant).invoice_read(id=invoice.id))
        self.assertEqual((data['kind'], data['lines'][0]['quantity'], data['supply_order']['id']),
                         ('invoice', 3, order['id']))
        self.assertEqual(self.api().invoice_search(kind='vendor', partner_id=self.customer.id)['total'], 0)

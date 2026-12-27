from odoo.tests import tagged

from .test_api import ApiCase


@tagged('post_install', '-at_install')
class TestSupplyApiTrade(ApiCase):
    """Plain sales and purchase orders through the app, by Odoo's own rules."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # the integration user needs Odoo's own sales/purchase rights for plain orders
        cls.service.group_ids |= cls.env.ref('purchase.group_purchase_user') | cls.env.ref('sales_team.group_sale_salesman')
        cls.vat = cls.env['account.tax'].create({'name': 'VAT 14', 'amount': 14, 'type_tax_use': 'sale'})
        cls.chips_hot.write({'taxes_id': [(6, 0, cls.vat.ids)], 'invoice_policy': 'delivery'})

    def sale(self, qty=10, **kw):
        return self.ok(self.api(self.sales).trade_create(
            kind='sale', partner_id=self.customer.id,
            lines=[{'product_id': self.chips_hot.id, 'quantity': qty, 'price_unit': 10}], **kw))

    def test_01_quotation_without_taxes_by_default_then_with(self):
        so = self.sale()
        self.assertEqual((so['state'], so['with_taxes'], so['amount_total']), ('draft', False, 100))
        so = self.ok(self.api(self.sales).trade_set_taxes(kind='sale', id=so['id'], with_taxes=True))
        self.assertEqual((so['lines'][0]['taxes'], so['amount_total']), (['VAT 14'], 114))

    def test_02_confirm_makes_the_delivery_by_odoo_rules_then_invoice(self):
        so = self.sale()
        so = self.ok(self.api(self.sales).trade_action(kind='sale', id=so['id'], action='confirm'))
        self.assertEqual(so['state'], 'sale')
        self.assertEqual([p['kind'] for p in so['pickings']], ['delivery'])
        self.assertNotIn('create_invoice', so['allowed_actions'], "delivery policy: nothing to invoice yet")
        # the warehouse screen handles the delivery like any other
        pid = so['pickings'][0]['id']
        mid = self.ok(self.api(self.keeper).picking_read(id=pid))['moves'][0]['id']
        self.ok(self.api(self.keeper).picking_save(id=pid, lines=[{'move_id': mid, 'quantity': 10}]))
        self.ok(self.api(self.keeper).picking_validate(id=pid))
        so = self.ok(self.api(self.accountant).trade_read(kind='sale', id=so['id']))
        self.assertEqual(so['lines'][0]['qty_moved'], 10)
        so = self.ok(self.api(self.accountant).trade_action(kind='sale', id=so['id'], action='create_invoice'))
        self.assertTrue(so['created'])
        self.assertEqual(so['lines'][0]['qty_invoiced'], 10)

    def test_03_automatic_delivery_invoice_and_return_credit_note(self):
        self.ok(self.api(self.boss).workflow_settings_save(values={
            'auto_delivery': True, 'auto_invoice': True, 'auto_post_invoice': True}))
        so = self.sale(qty=6)
        so = self.ok(self.api(self.sales).trade_action(kind='sale', id=so['id'], action='confirm'))
        line = so['lines'][0]
        self.assertEqual((line['qty_moved'], line['qty_invoiced']), (6, 6))
        self.assertEqual(so['invoices'][0]['state'], 'posted')
        so = self.ok(self.api(self.keeper).trade_return(kind='sale', id=so['id'],
                                                        lines=[{'line_id': line['id'], 'quantity': 2}]))
        self.assertEqual(so['lines'][0]['qty_moved'], 4)
        self.assertIn('out_refund', [m['move_type'] for m in so['invoices']])
        self.assertEqual(so['lines'][0]['qty_invoiced'], 4)
        # the delivery and its return both say which sales order they belong to
        api = self.api(self.keeper)
        for pick in so['pickings']:
            data = self.ok(api.picking_read(id=pick['id']))
            self.assertEqual((data['sale_order'], data['purchase_order']), ({'id': so['id'], 'name': so['name']}, None))
        found = {p['id'] for p in self.ok(api.picking_search(query=so['name']))}
        self.assertEqual(found, {p['id'] for p in so['pickings']})

    def test_04_purchase_receipt_and_bill(self):
        po = self.ok(self.api(self.sales).trade_create(
            kind='purchase', partner_id=self.vendor.id,
            lines=[{'product_id': self.chips_hot.id, 'quantity': 5, 'price_unit': 6}]))
        po = self.ok(self.api(self.sales).trade_action(kind='purchase', id=po['id'], action='confirm'))
        self.assertEqual((po['state'], [p['kind'] for p in po['pickings']]), ('purchase', ['receipt']))
        pid = po['pickings'][0]['id']
        read = self.ok(self.api(self.keeper).picking_read(id=pid))
        self.assertEqual((read['purchase_order'], read['sale_order'], read['supply_order']), ({'id': po['id'], 'name': po['name']}, None, None))
        self.assertIn(pid, [p['id'] for p in self.ok(self.api(self.keeper).picking_search(query=po['name']))])
        mid = self.ok(self.api(self.keeper).picking_read(id=pid))['moves'][0]['id']
        self.ok(self.api(self.keeper).picking_save(id=pid, lines=[{'move_id': mid, 'quantity': 5}]))
        self.ok(self.api(self.keeper).picking_validate(id=pid))
        po = self.ok(self.api(self.accountant).trade_action(kind='purchase', id=po['id'], action='create_invoice'))
        self.assertEqual(po['lines'][0]['qty_invoiced'], 5)

    def test_05_lines_units_and_rules(self):
        unit = self.chips_hot.uom_id
        box = self.env['uom.uom'].create({'name': 'Box of 12', 'relative_factor': 12, 'relative_uom_id': unit.id})
        so = self.sale(qty=1)
        so = self.ok(self.api(self.sales).trade_line_update(
            kind='sale', line_id=so['lines'][0]['id'], values={'uom_id': box.id, 'price_unit': 120}))
        self.assertEqual((so['lines'][0]['uom_id'], so['amount_untaxed']), (box.id, 120))
        so = self.ok(self.api(self.sales).trade_line_add(
            kind='sale', order_id=so['id'], line={'product_id': self.chips_cheese.id, 'quantity': 2}))
        self.assertEqual(len(so['lines']), 2)
        so = self.ok(self.api(self.sales).trade_action(kind='sale', id=so['id'], action='confirm'))
        self.bad(self.api(self.sales).trade_line_remove(kind='sale', line_id=so['lines'][1]['id']), 'user_error')
        self.bad(self.api(self.keeper).trade_create(kind='sale', partner_id=self.customer.id,
                                                    lines=[{'product_id': self.chips_hot.id, 'quantity': 1}]),
                 'access_denied')
        listed = self.api(self.sales).trade_search(kind='sale', query='Chips')
        self.assertIn(so['id'], [o['id'] for o in listed['data']])

    def test_06_scanning_items_and_lots_like_supply_orders(self):
        self.chips_hot.barcode = '6221000000010'
        lotted = self.env['product.product'].create({'name': 'Juice', 'type': 'consu', 'is_storable': True,
                                                     'tracking': 'lot', 'barcode': '6221000000034', 'list_price': 25})
        lot = self.env['stock.lot'].create({'name': 'LOT-J1', 'product_id': lotted.id})
        self.env['stock.quant']._update_available_quantity(lotted, self.wh.lot_stock_id, 50, lot_id=lot)
        so = self.sale(qty=1)
        api = self.api(self.sales)
        res = self.ok(api.trade_scan(kind='sale', order_id=so['id'], code='6221000000010'))
        self.assertEqual((res['outcome'], res['order']['lines'][0]['quantity']), ('quantity_increased', 2))
        self.assertEqual(res['order']['lines'][0]['taxes'], [], "the order is still without taxes")
        res = self.ok(api.trade_scan(kind='sale', order_id=so['id'], code='6221000000034'))
        self.assertEqual(res['outcome'], 'product_added')
        res = self.ok(api.trade_scan(kind='sale', order_id=so['id'], code='LOT-J1'))
        self.assertEqual(res['outcome'], 'lot_attached')
        juice = [l for l in res['order']['lines'] if l['product']['id'] == lotted.id][0]
        self.assertEqual(juice['lot']['name'], 'LOT-J1')
        self.assertEqual(self.ok(api.trade_scan(kind='sale', order_id=so['id'], code='nope'))['outcome'], 'unknown')
        so = self.ok(api.trade_action(kind='sale', id=so['id'], action='confirm'))
        order = self.env['sale.order'].browse(so['id'])
        move = order.order_line.filtered(lambda l: l.product_id == lotted).move_ids
        self.assertEqual(move.move_line_ids.lot_id, lot, "the scanned lot is reserved on the delivery")
        self.bad(api.trade_scan(kind='sale', order_id=so['id'], code='LOT-J1'), 'user_error')

    def test_07_purchase_new_lot_name_from_an_unknown_code(self):
        lotted = self.env['product.product'].create({'name': 'Juice', 'type': 'consu', 'is_storable': True,
                                                     'tracking': 'lot', 'barcode': '6221000000034'})
        po = self.ok(self.api(self.sales).trade_create(
            kind='purchase', partner_id=self.vendor.id, lines=[{'product_id': lotted.id, 'quantity': 3, 'price_unit': 5}]))
        res = self.ok(self.api(self.sales).trade_scan(kind='purchase', order_id=po['id'], code='NEW-LOT-77'))
        self.assertEqual((res['outcome'], res['order']['lines'][0]['lot_name']), ('new_lot_name', 'NEW-LOT-77'))
        self.ok(self.api(self.sales).trade_action(kind='purchase', id=po['id'], action='confirm'))
        receipt = self.env['purchase.order'].browse(po['id']).picking_ids
        self.assertEqual(receipt.move_ids.move_line_ids.mapped('lot_name'), ['NEW-LOT-77'])

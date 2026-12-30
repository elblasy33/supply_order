import uuid

from odoo.tests import tagged

from odoo.addons.supply_api.tests.test_api import ApiCase


@tagged('post_install', '-at_install')
class TestSupplyAdvance(ApiCase):
    """Pre-deliveries and pre-receipts through the app."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.warehouse = cls.env['stock.warehouse'].search([('company_id', '=', cls.env.company.id)], limit=1)
        cls.bank = cls.env['account.journal'].search(
            [('type', '=', 'bank'), ('company_id', '=', cls.env.company.id)], limit=1)
        cls.vat = cls.env['account.tax'].create({'name': 'VAT 14', 'amount': 14, 'type_tax_use': 'sale'})
        cls.box = cls.env['uom.uom'].create(
            {'name': 'Box of 12', 'relative_factor': 12, 'relative_uom_id': cls.chips_hot.uom_id.id})
        cls.item = cls.env['product.product'].create({
            'name': 'Advance item', 'type': 'consu', 'is_storable': True, 'list_price': 10, 'standard_price': 6,
            'taxes_id': [(6, 0, cls.vat.ids)], 'supplier_taxes_id': False, 'uom_ids': [(6, 0, cls.box.ids)]})
        cls.env['stock.quant']._update_available_quantity(cls.item, cls.warehouse.lot_stock_id, 100)

    def save(self, kind='delivery', who=None, qty=5, line=None, id=None, with_taxes=False, **values):
        partner = self.customer if kind == 'delivery' else self.vendor
        return self.api(who or self.boss).advance_save(
            kind=kind, id=id, with_taxes=with_taxes,
            values=dict({'partner_id': partner.id, 'warehouse_id': self.warehouse.id}, **values),
            lines=[dict({'product_id': self.item.id, 'quantity': qty, 'price_unit': 10}, **(line or {}))])

    def act(self, doc, action, who=None, **kw):
        return self.api(who or self.boss).advance_action(kind=doc['kind'], id=doc['id'], action=action, **kw)

    def test_01_delivery_makes_the_chain_and_cancel_reverses_it(self):
        doc = self.ok(self.save())
        self.assertEqual((doc['state'], doc['amount_total'], doc['with_taxes']), ('draft', 50, False))
        doc = self.ok(self.act(doc, 'validate'))
        self.assertEqual((doc['state'], doc['order']['state'], doc['has_discrepancy']), ('validated', 'sale', False))
        self.assertEqual([p['kind'] for p in doc['pickings']], ['delivery'])
        self.assertEqual([(m['state'], m['amount_total']) for m in doc['invoices']], [('posted', 50)])
        self.assertEqual(doc['allowed_actions'], ['cancel'])
        self.assertFalse(self.env['sale.order'].browse(doc['order']['id']).app_with_taxes)
        doc = self.ok(self.act(doc, 'cancel'))
        self.assertEqual((doc['state'], doc['order']['state'], doc['invoices'][0]['state']), ('cancelled', 'cancel', 'cancel'))
        self.assertEqual(self.ok(self.act(doc, 'draft'))['state'], 'draft')

    def test_02_receipt_paid_now(self):
        doc = self.ok(self.save('receipt', payment_mode='immediate', payment_journal_id=self.bank.id))
        doc = self.ok(self.act(doc, 'validate'))
        self.assertEqual((doc['order']['state'], [p['amount'] for p in doc['payments']]), ('purchase', [50]))
        self.assertIn(doc['payment_state'], ('paid', 'partial'))
        self.assertEqual(doc['report']['paid_amount'], 50)

    def test_03_taxes_units_and_editing_a_draft(self):
        doc = self.ok(self.save(with_taxes=True))
        self.assertAlmostEqual(doc['amount_total'], 57)
        line = doc['lines'][0]
        self.assertEqual({u['id'] for u in line['product']['uoms']}, {self.item.uom_id.id, self.box.id})
        doc = self.ok(self.save(id=doc['id'], qty=2, line={'id': line['id'], 'uom_id': self.box.id, 'price_unit': 115}))
        self.assertEqual(doc['lines'][0]['id'], line['id'])
        self.assertEqual((doc['lines'][0]['price_unit'], doc['amount_total'], doc['with_taxes']), (115, 230, False))
        doc = self.ok(self.act(doc, 'validate'))
        self.assertEqual((doc['has_discrepancy'], doc['invoices'][0]['amount_total']), (False, 230))
        self.bad(self.save(id=doc['id']), 'user_error')

    def test_03b_a_quantity_sent_without_prices_keeps_the_agreed_price(self):
        doc = self.ok(self.save(line={'price_unit': 7, 'discount': 10}))
        line, values = doc['lines'][0], {'partner_id': self.customer.id, 'warehouse_id': self.warehouse.id}
        doc = self.ok(self.api(self.boss).advance_save(kind='delivery', id=doc['id'], values=values, lines=[
            {'id': line['id'], 'product_id': self.item.id, 'uom_id': line['uom_id'], 'quantity': 8}]))
        line = doc['lines'][0]
        self.assertEqual((line['quantity'], line['price_unit'], line['discount']), (8, 7, 10))
        # another unit has another price: Odoo's own
        doc = self.ok(self.api(self.boss).advance_save(kind='delivery', id=doc['id'], values=values, lines=[
            {'id': line['id'], 'product_id': self.item.id, 'uom_id': self.box.id, 'quantity': 1}]))
        self.assertEqual(doc['lines'][0]['price_unit'], 120)

    def test_04_no_stock_leaves_the_draft_untouched(self):
        doc = self.ok(self.save(qty=1000))
        self.assertIn('Advance item', self.bad(self.act(doc, 'validate'), 'user_error')['message'])
        doc = self.ok(self.api(self.boss).advance_read(kind='delivery', id=doc['id']))
        self.assertEqual((doc['state'], doc['order'], doc['pickings']), ('draft', None, []))

    def test_05_the_same_key_validates_once(self):
        doc, key = self.ok(self.save()), str(uuid.uuid4())
        first = self.ok(self.act(doc, 'validate', idempotency_key=key))
        again = self.ok(self.act(doc, 'validate', idempotency_key=key))
        self.assertEqual(first['order'], again['order'])
        self.bad(self.act(doc, 'validate'), 'user_error')

    def test_06_roles_and_bad_input(self):
        doc = self.ok(self.save(who=self.sales))
        self.bad(self.act(doc, 'validate', who=self.sales), 'access_denied')
        self.bad(self.save(who=self.accountant), 'access_denied')
        self.bad(self.save(qty=0), 'validation_error')
        self.bad(self.save(warehouse_id=False), 'validation_error')
        self.bad(self.save(payment_mode='immediate'), 'not_found')
        self.bad(self.save(line={'uom_id': self.env.ref('uom.product_uom_kgm').id}), 'validation_error')
        self.bad(self.api(self.boss).advance_read(kind='x', id=1), 'validation_error')
        self.assertTrue(self.ok(self.act(doc, 'delete'))['deleted'])

    def test_07_search_and_discrepancy(self):
        doc = self.ok(self.act(self.ok(self.save()), 'validate'))
        self.env['sale.order'].browse(doc['order']['id']).order_line.product_uom_qty = 7
        self.env.flush_all()
        api = self.api(self.boss)
        found = api.advance_search(kind='delivery', query=doc['name'], discrepancy=True)
        self.assertEqual([(d['id'], d['has_discrepancy']) for d in self.ok(found)], [(doc['id'], True)])
        self.assertEqual(self.ok(api.advance_search(kind='delivery', query=doc['name'], state=['draft'])), [])
        options = self.ok(api.advance_options(kind='delivery'))
        self.assertIn(self.warehouse.id, [w['id'] for w in options['warehouses']])
        self.assertIn(self.bank.id, [j['id'] for j in options['journals']])

    # ---- a user who receives and delivers only -------------------------------------------------------------
    def stock(self):
        self.item.invalidate_recordset()
        return self.item.with_context(warehouse_id=self.warehouse.id).qty_available

    def two_lines(self, kind):
        partner = self.customer if kind == 'delivery' else self.vendor
        return self.ok(self.api(self.boss).advance_save(
            kind=kind, values={'partner_id': partner.id, 'warehouse_id': self.warehouse.id},
            lines=[{'product_id': self.item.id, 'quantity': q, 'price_unit': 10} for q in (5, 3)]))

    def test_08_delivery_without_approval_moves_the_goods_only(self):
        before = self.stock()
        doc = self.ok(self.act(self.two_lines('delivery'), 'validate', approve=False))
        self.assertEqual((doc['state'], doc['order']['state'], doc['has_discrepancy']), ('validated', 'draft', False), doc['report'])
        self.assertEqual([p['state'] for p in doc['pickings']], ['done'])
        self.assertEqual([(m['state'], m['amount_total']) for m in doc['invoices']], [('draft', 80)])
        self.assertEqual(self.stock(), before - 8)
        order = self.env['sale.order'].browse(doc['order']['id'])
        self.assertEqual(order.picking_ids.move_ids.mapped('quantity'), [5, 3], "the same item twice stays two lines")
        self.assertEqual(order.order_line.mapped('qty_delivered'), [5, 3])
        # approved in Odoo: nothing is delivered or invoiced a second time
        order.action_confirm()
        self.assertEqual((order.state, len(order.picking_ids), self.stock()), ('sale', 1, before - 8))
        invoice = self.env['account.move'].browse(doc['invoices'][0]['id'])
        invoice.action_post()
        self.assertEqual(order.order_line.mapped('qty_invoiced'), [5, 3])
        self.assertNotEqual(order.invoice_status, 'to invoice')
        doc = self.ok(self.act(doc, 'cancel'))
        self.assertEqual((doc['state'], self.stock()), ('cancelled', before))

    def test_09_receipt_without_approval_moves_the_goods_only(self):
        before = self.stock()
        doc = self.ok(self.act(self.two_lines('receipt'), 'validate', approve=False))
        self.assertEqual((doc['order']['state'], doc['has_discrepancy']), ('draft', False), doc['report'])
        self.assertEqual([p['state'] for p in doc['pickings']], ['done'])
        self.assertEqual([(m['state'], m['amount_total']) for m in doc['invoices']], [('draft', 80)])
        self.assertEqual(self.stock(), before + 8)
        order = self.env['purchase.order'].browse(doc['order']['id'])
        self.assertEqual(order.picking_ids.move_ids.mapped('quantity'), [5, 3])
        order.button_confirm()
        self.assertEqual((order.state, len(order.picking_ids), self.stock()), ('purchase', 1, before + 8))
        self.assertEqual(order.order_line.mapped('qty_received'), [5, 3])
        self.env['account.move'].browse(doc['invoices'][0]['id']).action_post()
        self.assertEqual(order.order_line.mapped('qty_invoiced'), [5, 3])
        self.assertNotEqual(order.invoice_status, 'to invoice')

    def test_10_a_draft_chain_is_not_paid_and_can_be_cancelled(self):
        before = self.stock()
        for kind in ('delivery', 'receipt'):
            doc = self.ok(self.save(kind, payment_mode='immediate', payment_journal_id=self.bank.id, payment_amount=20))
            doc = self.ok(self.act(doc, 'validate', approve=False))
            self.assertEqual((doc['payments'], doc['payment_amount'], doc['invoices'][0]['state']), ([], 20, 'draft'))
            doc = self.ok(self.act(doc, 'cancel'))
            self.assertEqual((doc['state'], doc['order']['state'], doc['invoices'][0]['state']), ('cancelled', 'cancel', 'cancel'))
            self.assertEqual(self.stock(), before)

    def test_11_cartons_and_goods_that_need_a_lot(self):
        before = self.stock()
        doc = self.ok(self.act(self.ok(self.save('receipt', qty=2, line={'uom_id': self.box.id})), 'validate', approve=False))
        self.assertEqual(self.stock(), before + 24)
        self.env['purchase.order'].browse(doc['order']['id']).button_confirm()
        self.assertEqual(self.stock(), before + 24)
        lotted = self.env['product.product'].create({'name': 'Needs lot', 'type': 'consu', 'is_storable': True, 'tracking': 'lot'})
        if 'lot_auto_generate' in lotted._fields:
            lotted.lot_auto_generate = False
        doc = self.ok(self.act(self.ok(self.save('receipt', line={'product_id': lotted.id})), 'validate', approve=False))
        self.assertEqual((doc['state'], [p['state'] for p in doc['pickings']], doc['order']['state']),
                         ('validated', ['assigned'], 'draft'), "left for the warehouse, which knows the lot")

    def test_12_no_stock_without_approval(self):
        doc = self.ok(self.save(qty=1000))
        self.bad(self.act(doc, 'validate', approve=False), 'user_error')
        self.assertEqual(self.ok(self.api(self.boss).advance_read(kind='delivery', id=doc['id']))['state'], 'draft')

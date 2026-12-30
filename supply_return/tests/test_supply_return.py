import uuid

from odoo.exceptions import UserError
from odoo.tests import tagged

from odoo.addons.supply_api.tests.test_api import ApiCase


@tagged('post_install', '-at_install')
class TestSupplyReturn(ApiCase):
    """Sales and purchase returns through the app."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.warehouse = cls.env['stock.warehouse'].search([('company_id', '=', cls.env.company.id)], limit=1)
        cls.box = cls.env['uom.uom'].create(
            {'name': 'Box of 12', 'relative_factor': 12, 'relative_uom_id': cls.chips_hot.uom_id.id})
        cls.vat = cls.env['account.tax'].create({'name': 'VAT 14', 'amount': 14, 'type_tax_use': 'sale'})
        Product = cls.env['product.product']
        base = {'type': 'consu', 'is_storable': True, 'list_price': 10, 'standard_price': 6, 'invoice_policy': 'delivery',
                'taxes_id': [(6, 0, cls.vat.ids)], 'supplier_taxes_id': False, 'uom_ids': [(6, 0, cls.box.ids)]}
        cls.item = Product.create(dict(base, name='Return item'))
        cls.lotted = Product.create(dict(base, name='Lotted item', tracking='lot'))
        cls.lot = cls.env['stock.lot'].create({'name': 'L-1', 'product_id': cls.lotted.id})
        cls.env['stock.quant']._update_available_quantity(cls.item, cls.warehouse.lot_stock_id, 100)
        cls.env['stock.quant']._update_available_quantity(cls.lotted, cls.warehouse.lot_stock_id, 20, lot_id=cls.lot)

    # ---- helpers ------------------------------------------------------------------------------------------
    def stock(self, product=None):
        product = product or self.item
        product.invalidate_recordset()
        return product.with_context(warehouse_id=self.warehouse.id).qty_available

    def balance(self, partner):
        lines = self.env['account.move.line'].search([
            ('partner_id', '=', partner.id), ('parent_state', '=', 'posted'),
            ('account_id.account_type', 'in', ('asset_receivable', 'liability_payable'))])
        return sum(lines.mapped('balance'))

    def save(self, kind='sale', who=None, lines=None, id=None, with_taxes=False, **values):
        partner = self.customer if kind == 'sale' else self.vendor
        values = dict({'partner_id': partner.id, 'warehouse_id': self.warehouse.id, 'reason': 'Expired'}, **values)
        return self.api(who or self.boss).return_save(
            kind=kind, id=id, with_taxes=with_taxes, values=values,
            lines=lines or [{'product_id': self.item.id, 'quantity': 5, 'price_unit': 10}])

    def act(self, doc, action, who=None, **kw):
        return self.api(who or self.boss).return_action(kind=doc['kind'], id=doc['id'], action=action, **kw)

    def sale(self, qty=10, product=None, uom=None, price=10, post=True):
        product = product or self.item
        order = self.env['sale.order'].create({
            'partner_id': self.customer.id, 'warehouse_id': self.warehouse.id, 'order_line': [(0, 0, {
                'product_id': product.id, 'product_uom_qty': qty, 'price_unit': price, 'tax_ids': False,
                'product_uom_id': (uom or product.uom_id).id})]})
        order.action_confirm()
        self.done(order.picking_ids)
        invoice = order._create_invoices()
        if post:
            invoice.action_post()
        return order, invoice

    def done(self, picking):
        picking.action_assign()
        for move in picking.move_ids:
            move.quantity = move.product_uom_qty
            move.picked = True
        picking.with_context(skip_backorder=True, skip_sms=True).button_validate()
        self.assertEqual(picking.state, 'done')

    def purchase(self, qty=10, price=6):
        order = self.env['purchase.order'].create({
            'partner_id': self.vendor.id, 'picking_type_id': self.warehouse.in_type_id.id, 'order_line': [(0, 0, {
                'product_id': self.item.id, 'product_qty': qty, 'price_unit': price, 'tax_ids': False})]})
        order.button_confirm()
        self.done(order.picking_ids)
        order.action_create_invoice()
        order.invoice_ids.invoice_date = '2026-12-01'
        order.invoice_ids.action_post()
        return order, order.invoice_ids

    def of(self, invoice, qty, **more):
        """The line of the app for the first item of an invoice."""
        return [dict({'invoice_line_id': invoice.invoice_line_ids[:1].id, 'quantity': qty}, **more)]

    def left(self, kind, invoice):
        return [l['returnable'] for l in self.ok(self.api(self.boss).return_invoice(kind=kind, invoice_id=invoice.id))['lines']]

    # ---- without an invoice ---------------------------------------------------------------------------------
    def test_01_sale_return_without_invoice(self):
        stock, balance = self.stock(), self.balance(self.customer)
        doc = self.ok(self.save())
        self.assertEqual((doc['state'], doc['amount_total'], doc['pickings'], doc['credit_notes']), ('draft', 50, [], []))
        self.assertEqual((self.stock(), self.balance(self.customer)), (stock, balance), "a draft moves nothing")
        doc = self.ok(self.act(doc, 'validate'))
        self.assertEqual((doc['state'], doc['allowed_actions']), ('validated', ['cancel']))
        self.assertEqual([(p['kind'], p['state']) for p in doc['pickings']], [('receipt', 'done')])
        self.assertEqual([(m['state'], m['amount_total']) for m in doc['credit_notes']], [('posted', 50)])
        self.assertEqual((self.stock(), self.balance(self.customer)), (stock + 5, balance - 50))
        doc = self.ok(self.act(doc, 'cancel'))
        self.assertEqual((doc['state'], doc['credit_notes'][0]['state'], doc['allowed_actions']), ('cancelled', 'cancel', []))
        self.assertEqual((self.stock(), self.balance(self.customer)), (stock, balance))

    def test_02_purchase_return_without_invoice(self):
        stock, balance = self.stock(), self.balance(self.vendor)
        doc = self.ok(self.save('purchase', lines=[{'product_id': self.item.id, 'quantity': 2, 'uom_id': self.box.id, 'price_unit': 72}]))
        doc = self.ok(self.act(doc, 'validate'))
        self.assertEqual([p['kind'] for p in doc['pickings']], ['delivery'])
        self.assertEqual((self.stock(), self.balance(self.vendor)), (stock - 24, balance + 144))
        self.ok(self.act(doc, 'cancel'))
        self.assertEqual((self.stock(), self.balance(self.vendor)), (stock, balance))

    def test_03_never_more_than_in_stock(self):
        doc = self.ok(self.save('purchase', lines=[{'product_id': self.item.id, 'quantity': 101, 'price_unit': 6}]))
        self.assertIn('only', self.bad(self.act(doc, 'validate'), 'user_error')['message'])
        self.assertEqual((self.stock(), self.env['supply.return'].browse(doc['id']).state), (100, 'draft'))
        # cancelling a sales return whose goods were sold again
        doc = self.ok(self.act(self.ok(self.save()), 'validate'))
        self.sale(103)
        self.bad(self.act(doc, 'cancel'), 'user_error')
        self.assertEqual(self.env['supply.return'].browse(doc['id']).credit_note_ids.state, 'posted')

    def test_04_damaged_goods_leave_the_saleable_stock(self):
        stock = self.stock()
        doc = self.ok(self.save(lines=[{'product_id': self.item.id, 'quantity': 1, 'uom_id': self.box.id, 'price_unit': 120}]))
        line = str(doc['lines'][0]['id'])
        self.bad(self.act(doc, 'validate', damaged={line: 2}), 'validation_error')
        doc = self.ok(self.act(doc, 'validate', damaged={line: 0.25}))
        self.assertEqual((doc['lines'][0]['qty_damaged'], doc['credit_notes'][0]['amount_total']), (0.25, 120))
        self.assertEqual(self.stock(), stock + 9)
        self.ok(self.act(doc, 'cancel'))
        self.assertEqual(self.stock(), stock)
        self.bad(self.save('purchase', lines=[{'product_id': self.item.id, 'quantity': 1, 'qty_damaged': 1}]), 'validation_error')

    # ---- from an invoice ----------------------------------------------------------------------------------------
    def test_05_from_a_sales_invoice(self):
        order, invoice = self.sale(10)
        self.assertEqual(self.left('sale', invoice), [10])
        found = self.ok(self.api(self.boss).return_invoices(kind='sale', partner_id=self.customer.id, query='Return it'))
        self.assertEqual([i['id'] for i in found], invoice.ids)
        self.bad(self.save(invoice_id=invoice.id, lines=self.of(invoice, 11)), 'user_error')
        doc = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 4, price_unit=1)))
        self.assertEqual((doc['amount_total'], doc['lines'][0]['returnable']), (40, 10), "the price is the invoice's")
        self.ok(self.act(doc, 'validate'))
        self.assertEqual((invoice.amount_residual, order.order_line.qty_delivered, order.order_line.qty_invoiced), (60, 6, 6))
        self.assertEqual((order.invoice_status, self.left('sale', invoice)), ('invoiced', [6]))
        second = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 6)))
        third = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 6)))
        self.ok(self.act(second, 'validate'))
        self.bad(self.act(third, 'validate'), 'user_error')  # two drafts: the second one finds nothing left
        self.assertEqual((invoice.amount_residual, self.left('sale', invoice)), (0, [0]))
        self.ok(self.act(doc, 'cancel'))
        self.assertEqual((order.order_line.qty_delivered, order.order_line.qty_invoiced, self.left('sale', invoice)), (4, 4, [4]))
        self.ok(self.act(third, 'delete'))
        again = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 4)))
        self.ok(self.act(again, 'validate'))
        self.assertEqual((order.order_line.qty_delivered, self.stock()), (0, 100))

    def test_06_from_a_vendor_bill(self):
        order, bill = self.purchase(10)
        doc = self.ok(self.save('purchase', invoice_id=bill.id, lines=self.of(bill, 3)))
        self.ok(self.act(doc, 'validate'))
        self.assertEqual((bill.amount_residual, order.order_line.qty_received, order.order_line.qty_invoiced), (42, 7, 7))
        self.assertEqual((self.stock(), self.left('purchase', bill)), (107, [7]))
        self.ok(self.act(doc, 'cancel'))
        self.assertEqual((bill.amount_residual, order.order_line.qty_received, self.stock()), (60, 10, 110))

    def test_07_smaller_units_of_an_invoice(self):
        _order, invoice = self.sale(1, uom=self.box, price=120)
        for _i in range(3):
            doc = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 4, uom_id=self.item.uom_id.id)))
            self.assertEqual(doc['amount_total'], 40)
            self.ok(self.act(doc, 'validate'))
        self.assertEqual((self.left('sale', invoice), self.stock(), invoice.amount_residual), ([0], 100, 0))

    def test_08_other_credit_notes_and_returns_count(self):
        order, invoice = self.sale(10)
        # a return made on the order's own screen and not credited yet: those goods already came back
        self.ok(self.api(self.boss).trade_return(kind='sale', id=order.id, lines=[{'line_id': order.order_line.id, 'quantity': 3}]))
        self.assertEqual(self.left('sale', invoice), [7])
        # a plain invoice, without any order, credited by hand in Odoo
        plain = self.env['account.move'].create({
            'move_type': 'out_invoice', 'partner_id': self.customer.id, 'invoice_date': '2026-12-01',
            'invoice_line_ids': [(0, 0, {'product_id': self.item.id, 'quantity': 8, 'price_unit': 10, 'tax_ids': False})]})
        plain.action_post()
        self.assertEqual(self.left('sale', plain), [8])
        credit = plain._reverse_moves([{'invoice_date': '2026-12-02'}])
        credit.invoice_line_ids.quantity = 5
        credit.action_post()
        self.assertEqual(self.left('sale', plain), [3])

    def test_09_supply_order(self):
        order = self.ok(self.api(self.boss).order_create(
            partner_id=self.customer.id, order_type='sale', warehouse_id=self.warehouse.id,
            lines=[{'product_id': self.item.id, 'qty_requested': 10, 'price_unit': 10}]))
        supply = self.env['supply.order'].browse(order['id'])
        supply.action_confirm()
        supply.action_prepare_transfer()
        for picking in supply.picking_ids.filtered(lambda p: p.state not in ('done', 'cancel')):
            self.done(picking)
        if not supply.invoice_ids:
            supply.action_create_invoice()
        invoice = supply.invoice_ids
        if invoice.state == 'draft':
            invoice.action_post()
        doc = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 4)))
        doc = self.ok(self.act(doc, 'validate'))
        line = supply.line_ids
        self.assertEqual((line.qty_done, line.qty_invoiced), (6, 6))
        self.assertFalse(line._get_refundable() or line._get_invoiceable(), "the order offers nothing more")
        self.assertEqual(self.env['account.move'].browse(doc['credit_notes'][0]['id']).supply_order_id, supply)
        self.ok(self.act(doc, 'cancel'))
        self.assertEqual((line.qty_done, line.qty_invoiced), (10, 10))
        self.assertFalse(line._get_refundable() or line._get_invoiceable())

    def test_10_lots(self):
        order, invoice = self.sale(6, product=self.lotted)
        doc = self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 2, qty_damaged=1)))
        self.ok(self.act(doc, 'validate'))
        moves = self.env['supply.return'].browse(doc['id']).picking_ids.move_line_ids
        self.assertEqual((moves.lot_id, self.stock(self.lotted)), (self.lot, 15))
        self.ok(self.act(doc, 'cancel'))
        self.assertEqual((self.stock(self.lotted), order.order_line.qty_delivered), (14, 6))
        # without an invoice the lot must be written
        line = {'product_id': self.lotted.id, 'quantity': 1, 'price_unit': 10}
        doc = self.ok(self.save(lines=[line]))
        self.bad(self.act(doc, 'validate'), 'user_error')
        self.ok(self.act(self.ok(self.save(id=doc['id'], lines=[dict(line, lot_name='OLD-7')])), 'validate'))
        self.assertTrue(self.env['stock.lot'].search([('name', '=', 'OLD-7'), ('product_id', '=', self.lotted.id)]))
        # to a vendor: any lot in stock, or the one written
        for more, code in ((dict(lot_name='L-1', quantity=14), None), (dict(lot_name='NOPE'), 'user_error'), ({}, None)):
            doc = self.ok(self.save('purchase', lines=[dict(line, **more)]))
            res = self.act(doc, 'validate')
            self.bad(res, code) if code else self.ok(res)
        self.assertEqual(self.stock(self.lotted), 0)

    # ---- guards ----------------------------------------------------------------------------------------------------
    def test_11_who_may_do_what(self):
        doc = self.ok(self.save(who=self.keeper, lines=[{'product_id': self.item.id, 'quantity': 5}]))
        self.assertEqual((doc['lines'][0]['price_unit'], doc['allowed_actions']), (10, ['edit', 'delete']))
        line = doc['lines'][0]['id']
        self.ok(self.save(id=doc['id'], lines=[{'id': line, 'product_id': self.item.id, 'quantity': 5, 'price_unit': 9}]))
        doc = self.ok(self.api(self.keeper).return_read(kind='sale', id=doc['id']))
        doc = self.ok(self.save(who=self.keeper, id=doc['id'], lines=[
            {'id': doc['lines'][0]['id'], 'product_id': self.item.id, 'quantity': 3}]))
        self.assertEqual(doc['amount_total'], 27, "the price given by the manager stays")
        self.bad(self.act(doc, 'validate', who=self.keeper), 'access_denied')
        doc = self.ok(self.act(doc, 'validate', who=self.accountant))
        self.bad(self.act(doc, 'cancel', who=self.accountant), 'access_denied')
        self.bad(self.save(id=doc['id']), 'user_error')
        self.bad(self.act(doc, 'delete'), 'user_error')
        self.bad(self.act(doc, 'validate'), 'user_error')

    def test_12_what_is_asked_for(self):
        self.assertEqual(self.bad(self.save(reason=' '), 'validation_error')['field'], 'reason')
        self.bad(self.save(partner_id=None), 'validation_error')
        self.bad(self.save(lines=[{'product_id': self.item.id, 'quantity': 0}]), 'validation_error')
        doc = self.ok(self.save(lines=[{'product_id': self.item.id, 'quantity': 1, 'price_unit': 0}]))
        self.bad(self.act(doc, 'validate'), 'user_error')
        _order, invoice = self.sale(5)
        self.bad(self.save('purchase', invoice_id=invoice.id, lines=self.of(invoice, 1)), 'validation_error')
        self.bad(self.save(invoice_id=invoice.id, lines=[{'invoice_line_id': 999999999, 'product_id': self.item.id, 'quantity': 1}]), 'validation_error')

    def test_13_same_key_once_and_taxes(self):
        doc = self.ok(self.save(with_taxes=True))
        self.assertAlmostEqual(doc['amount_total'], 57)
        key = str(uuid.uuid4())
        first = self.ok(self.act(doc, 'validate', idempotency_key=key))
        self.assertEqual(self.ok(self.act(doc, 'validate', idempotency_key=key)), first)
        self.assertEqual(self.stock(), 105)

    def test_14_credit_note_and_pre_delivery_are_guarded(self):
        doc = self.ok(self.act(self.ok(self.save()), 'validate'))
        credit = self.env['account.move'].browse(doc['credit_notes'][0]['id'])
        with self.assertRaises(UserError):
            credit.button_draft()
        ahead = self.ok(self.api(self.boss).advance_save(
            kind='delivery', values={'partner_id': self.customer.id, 'warehouse_id': self.warehouse.id},
            lines=[{'product_id': self.item.id, 'quantity': 5, 'price_unit': 10}]))
        ahead = self.ok(self.api(self.boss).advance_action(kind='delivery', id=ahead['id'], action='validate'))
        for p in self.env['stock.picking'].browse([p['id'] for p in ahead['pickings']]):
            if p.state != 'done':
                self.done(p)
        invoice = self.env['account.move'].browse(ahead['invoices'][0]['id'])
        doc = self.ok(self.act(self.ok(self.save(invoice_id=invoice.id, lines=self.of(invoice, 2))), 'validate'))
        self.assertFalse(self.ok(self.api(self.boss).advance_read(kind='delivery', id=ahead['id']))['has_discrepancy'])
        self.bad(self.api(self.boss).advance_action(kind='delivery', id=ahead['id'], action='cancel'), 'user_error')
        self.ok(self.act(doc, 'cancel'))

    def test_15_lists_dashboard_and_paper(self):
        doc = self.ok(self.save(reason='Broken bags'))
        page = self.api(self.boss).return_search(kind='sale', query='Broken', state=['draft'])
        self.assertEqual([d['id'] for d in page['data']], [doc['id']])
        self.assertFalse(self.api(self.boss).return_search(kind='purchase', query='Broken')['data'])
        dash = self.ok(self.api(self.boss).dashboard(sections=['salesreturn']))
        self.assertGreaterEqual(dash['salesreturn']['drafts'], 1)
        report = self.env['ir.actions.report']
        html = report._render_qweb_html('supply_return.report_supply_return', [doc['id']])[0].decode()
        plain = report._render_qweb_html('supply_return.report_supply_return_plain', [doc['id']])[0].decode()
        self.assertIn('Broken bags', plain)
        self.assertIn('50.00', html)
        self.assertNotIn('50.00', plain)

    def test_16_odoo_form_takes_what_is_left(self):
        _order, invoice = self.sale(10)
        doc = self.env['supply.return'].create({
            'kind': 'sale', 'partner_id': self.customer.id, 'warehouse_id': self.warehouse.id, 'reason': 'x', 'invoice_id': invoice.id})
        doc.action_fill_from_invoice()
        self.assertEqual((doc.line_ids.quantity, doc.amount_total, doc.name[:3]), (10, 100, 'SR/'))
        doc.action_validate()
        self.assertEqual(invoice.amount_residual, 0)

    def test_17_discount_line_of_the_invoice(self):
        """A discount written as a line of its own: returned goods are credited less their share of it."""
        _order, invoice = self.sale(qty=10, price=10, post=False)
        invoice.write({'invoice_line_ids': [(0, 0, {'name': 'Discount', 'quantity': 1, 'price_unit': -10, 'tax_ids': False})]})
        invoice.action_post()
        source = self.api(self.boss).return_invoice(kind='sale', invoice_id=invoice.id)['data']
        self.assertAlmostEqual(source['discount_rate'], 0.1)
        before = self.balance(self.customer)
        for qty, credit in ((4, 36), (6, 54)):
            doc = self.save(invoice_id=invoice.id, lines=[
                {'invoice_line_id': source['lines'][0]['invoice_line_id'], 'quantity': qty}])['data']
            self.assertEqual((doc['amount_discount'], doc['amount_total']), (qty, credit))
            doc = self.act(doc, 'validate')['data']
            self.assertEqual(doc['credit_notes'][0]['amount_total'], credit)
        self.assertEqual(self.balance(self.customer), before - 90)

    # ---- a user who receives and delivers only -------------------------------------------------------------
    def test_18_without_approval_the_credit_note_waits(self):
        _order, invoice = self.sale(10)
        owed, before = self.balance(self.customer), self.stock()
        lines = [{'invoice_line_id': invoice.invoice_line_ids.id, 'product_id': self.item.id, 'quantity': 4}]
        doc = self.ok(self.act(self.ok(self.save(invoice_id=invoice.id, lines=lines)), 'validate', approve=False))
        self.assertEqual((doc['state'], doc['pickings'][0]['state'], doc['credit_notes'][0]['state']), ('validated', 'done', 'draft'))
        self.assertEqual((self.stock(), self.balance(self.customer)), (before + 4, owed), "the account waits for the approval")
        self.assertEqual(self.env['supply.return']._returnable(invoice), {invoice.invoice_line_ids: 6}, "never returned twice")
        self.env['account.move'].browse(doc['credit_notes'][0]['id']).action_post()
        self.assertEqual(self.balance(self.customer), owed - 40)
        doc = self.ok(self.save('purchase'))
        before = self.stock()
        doc = self.ok(self.act(doc, 'validate', approve=False))
        self.assertEqual((doc['credit_notes'][0]['state'], self.stock()), ('draft', before - 5))
        doc = self.ok(self.act(doc, 'cancel'))
        self.assertEqual((doc['state'], doc['credit_notes'][0]['state'], self.stock()), ('cancelled', 'cancel', before))

    def test_19_documents_waiting_for_approval(self):
        api = self.api(self.boss)
        waiting = lambda: {(r['kind'], r['id']): r for r in self.ok(api.pending_documents(limit=200))}
        self.assertFalse(waiting())
        back = self.ok(self.act(self.ok(self.save()), 'validate', approve=False))
        bank = self.env['account.journal'].search([('type', '=', 'bank')], limit=1)
        made = {}
        for kind, partner in (('delivery', self.customer), ('receipt', self.vendor)):
            doc = self.ok(api.advance_save(
                kind=kind, values={'partner_id': partner.id, 'warehouse_id': self.warehouse.id, 'payment_mode': 'immediate',
                                   'payment_journal_id': bank.id},
                lines=[{'product_id': self.item.id, 'quantity': 2, 'price_unit': 10}]))
            made[kind] = self.ok(api.advance_action(kind=kind, id=doc['id'], action='validate', approve=False))
        rows = waiting()
        self.assertEqual(set(rows), {('sale_return', back['id']), *((k, d['id']) for k, d in made.items())})
        row = rows['delivery', made['delivery']['id']]
        self.assertEqual((row['order']['id'], len(row['invoices']), row['payment_missing'], row['side'], row['amount_total']),
                         (made['delivery']['order']['id'], 1, True, 'sale', 20))
        self.env['sale.order'].browse(made['delivery']['order']['id']).action_confirm()
        invoice = self.env['account.move'].browse(made['delivery']['invoices'][0]['id'])
        invoice.action_post()
        row = waiting()['delivery', made['delivery']['id']]
        self.assertEqual((row['order'], row['invoices'], row['payment_missing']), (None, [], True), "the payment is still to be written")
        self.env['account.payment.register'].with_context(active_model='account.move', active_ids=invoice.ids).create(
            {'journal_id': bank.id})._create_payments()
        self.env.flush_all()
        self.assertNotIn(('delivery', made['delivery']['id']), waiting())
        self.env['account.move'].browse(back['credit_notes'][0]['id']).action_post()
        self.assertEqual(set(waiting()), {('receipt', made['receipt']['id'])})
        # validated with approval: nothing waits
        self.ok(self.act(self.ok(self.save()), 'validate'))
        self.assertEqual(set(waiting()), {('receipt', made['receipt']['id'])})

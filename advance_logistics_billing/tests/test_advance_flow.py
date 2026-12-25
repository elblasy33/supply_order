from odoo import Command
from odoo.exceptions import AccessError, UserError
from odoo.tests import Form, new_test_user, tagged
from odoo.addons.account.tests.common import AccountTestInvoicingCommon


@tagged('post_install', '-at_install')
class TestAdvanceFlow(AccountTestInvoicingCommon):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env.user.write({'group_ids': [
            Command.link(cls.env.ref('advance_logistics_billing.group_advance_delivery_manager').id),
            Command.link(cls.env.ref('advance_logistics_billing.group_advance_receipt_manager').id)]})
        cls.company = cls.env.company
        cls.bank_journal = cls.env['account.journal'].search(
            [('type', '=', 'bank'), ('company_id', '=', cls.company.id)], limit=1)
        cls.warehouse = cls.env['stock.warehouse'].search([('company_id', '=', cls.company.id)], limit=1)
        cls.partner = cls.env['res.partner'].create({'name': 'ALB Partner'})
        cls.product = cls.env['product.product'].create({
            'name': 'ALB Product', 'is_storable': True, 'type': 'consu',
            'list_price': 100.0, 'standard_price': 60.0,
            'invoice_policy': 'delivery',  # must still be invoiced fully
        })
        cls.env['stock.quant']._update_available_quantity(
            cls.product, cls.warehouse.lot_stock_id, 50.0)

    def _delivery(self, qty=5, **kw):
        return self.env['advance.delivery'].create(dict({
            'partner_id': self.partner.id, 'warehouse_id': self.warehouse.id,
            'line_ids': [Command.create({'product_id': self.product.id, 'qty': qty})],
        }, **kw))

    def _receipt(self, qty=5, **kw):
        return self.env['advance.receipt'].create(dict({
            'partner_id': self.partner.id, 'warehouse_id': self.warehouse.id,
            'line_ids': [Command.create({'product_id': self.product.id, 'qty': qty})],
        }, **kw))

    def test_delivery_done_posted_immediate_payment(self):
        self.company.write({'alb_delivery_picking_mode': 'done', 'alb_delivery_invoice_mode': 'posted'})
        doc = self._delivery(payment_mode='immediate', payment_journal_id=self.bank_journal.id)
        doc.action_validate()
        self.assertEqual(doc.state, 'validated')
        self.assertEqual(doc.sale_order_id.state, 'sale')
        self.assertEqual(doc.picking_ids.state, 'done')
        self.assertEqual(doc.invoice_ids.state, 'posted')
        self.assertEqual(doc.invoice_ids.invoice_line_ids.quantity, 5)
        self.assertEqual(len(doc.payment_ids), 1)
        self.assertEqual(doc.payment_state, 'paid')
        self.assertEqual(self.product.with_context(warehouse_id=self.warehouse.id).qty_available, 45)
        report = self.env['advance.reconciliation.report'].search([('name', '=', doc.name)])
        self.assertTrue(report)
        self.assertFalse(report.has_discrepancy)

    def test_delivery_waiting_deferred(self):
        self.company.write({'alb_delivery_picking_mode': 'waiting', 'alb_delivery_invoice_mode': 'posted'})
        doc = self._delivery()
        doc.action_validate()
        self.assertIn(doc.picking_ids.state, ('assigned', 'confirmed'))
        self.assertEqual(doc.invoice_ids.state, 'posted')
        self.assertEqual(doc.payment_state, 'not_paid')
        self.assertFalse(doc.payment_ids)

    def test_delivery_draft_modes(self):
        self.company.write({'alb_delivery_picking_mode': 'draft', 'alb_delivery_invoice_mode': 'draft'})
        doc = self._delivery()
        doc.action_validate()
        self.assertEqual(doc.picking_ids.state, 'draft')
        self.assertEqual(doc.invoice_ids.state, 'draft')

    def test_insufficient_stock_blocks_and_rolls_back(self):
        self.company.alb_delivery_stock_policy = 'block'
        doc = self._delivery(qty=500)
        with self.assertRaises(UserError):
            doc.action_validate()
        self.assertEqual(doc.state, 'draft')
        self.assertFalse(self.env['sale.order'].search([('advance_delivery_id', '=', doc.id)]))

    def test_receipt_flow_and_cancel(self):
        self.company.write({'alb_receipt_picking_mode': 'done', 'alb_receipt_invoice_mode': 'posted'})
        doc = self._receipt(payment_mode='immediate', payment_journal_id=self.bank_journal.id)
        doc.action_validate()
        self.assertEqual(doc.purchase_order_id.state, 'purchase')
        self.assertEqual(doc.picking_ids.state, 'done')
        self.assertEqual(doc.invoice_ids.move_type, 'in_invoice')
        self.assertEqual(doc.payment_state, 'paid')
        doc.action_cancel()
        self.assertEqual(doc.state, 'cancelled')
        self.assertEqual(doc.invoice_ids.state, 'cancel')

    def test_discrepancy_detected(self):
        self.company.write({'alb_delivery_picking_mode': 'waiting', 'alb_delivery_invoice_mode': 'draft'})
        doc = self._delivery()
        doc.action_validate()
        doc.invoice_ids.invoice_line_ids.quantity = 2  # manual tampering
        self.env.flush_all()
        report = self.env['advance.reconciliation.report'].search([('name', '=', doc.name)])
        self.assertTrue(report.has_discrepancy)

    def test_packaging_unit_is_not_a_discrepancy(self):
        box = self.env['uom.uom'].create(
            {'name': 'ALB box 12', 'relative_factor': 12, 'relative_uom_id': self.product.uom_id.id})
        self.product.uom_ids = box
        for kind, make in (('delivery', self._delivery), ('receipt', self._receipt)):
            doc = make(qty=2)
            doc.line_ids.uom_id = box
            doc.action_validate()
            self.env.flush_all()
            report = self.env['advance.reconciliation.report'].search([('doc_id', '=', doc.id), ('kind', '=', kind)])
            self.assertEqual((report.doc_stock_qty, report.move_qty, report.has_discrepancy), (24, 24, False), kind)

    def test_validated_locked(self):
        doc = self._delivery()
        doc.action_validate()
        with self.assertRaises(UserError):
            doc.partner_id = self.env['res.partner'].create({'name': 'Other'})

    # -- the level without prices ---------------------------------------
    PRICES = {
        'delivery': ('amount_untaxed', 'amount_total', 'payment_amount', 'promo_amount', 'sale_order_id',
                     'invoice_ids', 'payment_ids'),
        'receipt': ('amount_untaxed', 'amount_total', 'payment_amount', 'purchase_order_id', 'invoice_ids', 'payment_ids'),
    }
    LINE_PRICES = ('price_unit', 'discount', 'price_subtotal', 'price_total')

    def _operator(self, kind):
        return new_test_user(
            self.env, 'alb_operator_%s' % kind, 'base.group_user,advance_logistics_billing.group_advance_%s_operator' % kind,
            company_id=self.company.id, company_ids=[Command.set(self.company.ids)])

    def test_operator_never_reads_or_writes_prices(self):
        for kind, make in (('delivery', self._delivery), ('receipt', self._receipt)):
            user, doc = self._operator(kind), make()
            mine = doc.with_user(user)
            mine.invalidate_recordset()
            for record, names in ((mine, self.PRICES[kind]), (mine.line_ids, self.LINE_PRICES)):
                self.assertFalse(set(names) & set(record.fields_get()))
                for name in names:
                    with self.assertRaises(AccessError):
                        record.read([name])
            with self.assertRaises(AccessError):
                mine.line_ids.price_unit = 1
            with self.assertRaises(AccessError):
                mine.search([('amount_total', '>', 10)])
            for view_type in ('list', 'form', 'search'):
                arch = mine.get_view(view_type=view_type)['arch']
                for name in self.PRICES[kind] + self.LINE_PRICES + ('tax_ids', 'payment_mode', 'payment_journal_id'):
                    self.assertNotIn('name="%s"' % name, arch)
            # nor through the documents behind it, nor the product card
            for model in ('advance.reconciliation.report', 'sale.order', 'purchase.order', 'account.move', 'account.payment'):
                with self.assertRaises(AccessError):
                    self.env[model].with_user(user).search([])
            for ref in ('product_view_list_no_prices', 'product_view_kanban_no_prices'):
                view = self.env.ref('advance_logistics_billing.%s' % ref)
                arch = self.env['product.product'].with_user(user).get_view(view.id, view.type)['arch']
                self.assertNotIn('price', arch)
            self.assertIn("'no_open': True", mine.get_view(view_type='form')['arch'])

    def test_operator_creates_and_validates_but_does_not_cancel(self):
        self.company.write({
            'alb_delivery_picking_mode': 'done', 'alb_delivery_invoice_mode': 'posted',
            'alb_receipt_picking_mode': 'done', 'alb_receipt_invoice_mode': 'posted'})
        self.product.standard_price = 60
        for kind in ('delivery', 'receipt'):
            user = self._operator(kind)
            with Form(self.env['advance.%s' % kind].with_user(user)) as form:
                form.partner_id = self.partner
                with form.line_ids.new() as line:
                    line.product_id = self.product
                    line.qty = 3
            mine = form.record
            doc = mine.sudo()
            self.assertGreater(doc.amount_total, 0)  # priced by Odoo, without being shown
            copy = mine.copy()
            self.assertEqual((copy.state, copy.sudo().amount_total), ('draft', doc.amount_total))
            self.assertFalse(copy.env.su)
            mine.action_validate()
            self.assertEqual((doc.state, doc.picking_ids.state, doc.invoice_ids.state), ('validated', 'done', 'posted'))
            self.assertEqual(doc.invoice_ids.amount_untaxed, doc.amount_untaxed)
            mine.invalidate_recordset()
            self.assertEqual(mine.picking_count, 1)
            with self.assertRaises(AccessError):
                mine.action_cancel()
            self.assertEqual(doc.state, 'validated')

    def test_quantity_changed_by_an_operator_keeps_the_agreed_price(self):
        for kind, make in (('delivery', self._delivery), ('receipt', self._receipt)):
            line = make().line_ids
            line.write({'price_unit': 95, 'discount': 5})
            with Form(line[line._fields[kind + '_id'].name].with_user(self._operator(kind))) as form:
                with form.line_ids.edit(0) as row:
                    row.qty = 9
            self.assertEqual((line.qty, line.price_unit, line.discount), (9, 95, 5))

    def test_only_the_units_of_the_product_are_offered(self):
        self.env.ref('base.group_user').implied_ids += self.env.ref('uom.group_uom')
        box, case = self.env['uom.uom'].create([
            {'name': 'ALB box 6', 'relative_factor': 6, 'relative_uom_id': self.product.uom_id.id},
            {'name': 'ALB case 24', 'relative_factor': 24, 'relative_uom_id': self.product.uom_id.id}])
        self.product.uom_ids = box
        self.product.seller_ids = [Command.create({'partner_id': self.partner.id, 'uom_id': case.id})]
        unit = self.product.uom_id
        for kind, make, units in (('delivery', self._delivery, unit | box), ('receipt', self._receipt, unit | box | case)):
            line = make().line_ids
            self.assertEqual(line.allowed_uom_ids, units)
            self.assertEqual(line.with_user(self._operator(kind)).allowed_uom_ids, units)
            self.assertIn('allowed_uom_ids', line._fields['uom_id'].get_description(self.env)['domain'])

    def test_operator_validates_a_paid_document_of_a_manager(self):
        doc = self._delivery(payment_mode='immediate', payment_journal_id=self.bank_journal.id)
        doc.with_user(self._operator('delivery')).action_validate()
        self.assertEqual(doc.payment_state, 'paid')

    def test_printed_document_shows_prices_only_to_who_may_see_them(self):
        for kind, make in (('delivery', self._delivery), ('receipt', self._receipt)):
            doc = make()
            doc.line_ids.price_unit = 777
            doc.action_validate()
            report = 'advance_logistics_billing.report_advance_%s' % kind
            Report = self.env['ir.actions.report']

            def page(reports):  # without the header, whose encoded logo may hold any digits
                return reports._render_qweb_html(report, doc.ids)[0].decode().split('<div class="page">')[1]

            html = page(Report)
            order = doc.sale_order_id if kind == 'delivery' else doc.purchase_order_id
            for word in ('777', '3,885', 'ALB Product', 'Customer' if kind == 'delivery' else 'Vendor', order.name):
                self.assertIn(word, html)
            html = page(Report.with_user(self._operator(kind)))
            self.assertIn('ALB Product', html)
            for word in ('777', '3,885', 'Unit Price', 'Total', 'Invoice:', order.name):
                self.assertNotIn(word, html)


@tagged('post_install', '-at_install')
class TestAdvanceOdooFeatures(AccountTestInvoicingCommon):
    """Standard Odoo features must keep working through the automation chain."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env.user.write({'group_ids': [
            Command.link(cls.env.ref('advance_logistics_billing.group_advance_delivery_manager').id),
            Command.link(cls.env.ref('advance_logistics_billing.group_advance_receipt_manager').id)]})
        cls.company = cls.env.company
        cls.company.write({'alb_delivery_picking_mode': 'done', 'alb_delivery_invoice_mode': 'posted',
                           'alb_receipt_picking_mode': 'done', 'alb_receipt_invoice_mode': 'posted'})
        cls.warehouse = cls.env['stock.warehouse'].search([('company_id', '=', cls.company.id)], limit=1)
        cls.partner = cls.env['res.partner'].create({'name': 'Feature Partner'})
        cls.product = cls.env['product.product'].create({
            'name': 'Feat Product', 'is_storable': True, 'type': 'consu',
            'list_price': 100.0, 'standard_price': 60.0, 'taxes_id': False, 'supplier_taxes_id': False})
        cls.env['stock.quant']._update_available_quantity(cls.product, cls.warehouse.lot_stock_id, 50.0)

    def _delivery(self, lines, **kw):
        return self.env['advance.delivery'].create(dict({
            'partner_id': self.partner.id, 'warehouse_id': self.warehouse.id,
            'line_ids': [Command.create(l) for l in lines]}, **kw))

    def _receipt(self, lines, **kw):
        return self.env['advance.receipt'].create(dict({
            'partner_id': self.partner.id, 'warehouse_id': self.warehouse.id,
            'line_ids': [Command.create(l) for l in lines]}, **kw))

    def test_pricelist_quantity_break_and_discount(self):
        self.env.user.group_ids |= self.env.ref('product.group_product_pricelist')
        pricelist = self.env['product.pricelist'].create({
            'name': 'Break', 'item_ids': [Command.create({
                'applied_on': '0_product_variant', 'product_id': self.product.id,
                'compute_price': 'fixed', 'fixed_price': 70.0, 'min_quantity': 10})]})
        self.partner.property_product_pricelist = pricelist
        doc = self._delivery([{'product_id': self.product.id, 'qty': 12}])
        self.assertEqual(doc.pricelist_id, pricelist)
        self.assertEqual(doc.line_ids.price_unit, 70.0)
        small = self._delivery([{'product_id': self.product.id, 'qty': 2}])
        self.assertEqual(small.line_ids.price_unit, 100.0)
        doc.action_validate()
        self.assertEqual(doc.sale_order_id.order_line.price_unit, 70.0)
        self.assertEqual(doc.invoice_ids.invoice_line_ids.price_unit, 70.0)
        self.assertEqual(doc.invoice_ids.amount_total, 840.0)

    def test_manual_discount_flows_to_invoice(self):
        doc = self._delivery([{'product_id': self.product.id, 'qty': 4, 'discount': 10.0}])
        doc.action_validate()
        self.assertEqual(doc.sale_order_id.order_line.discount, 10.0)
        self.assertEqual(doc.invoice_ids.invoice_line_ids.discount, 10.0)
        self.assertEqual(doc.invoice_ids.amount_total, 360.0)
        self.assertFalse(self.env['advance.reconciliation.report'].search(
            [('name', '=', doc.name)]).has_discrepancy)

    def test_uom_price_and_stock(self):
        dozen = self.env.ref('uom.product_uom_dozen')
        doc = self._delivery([{'product_id': self.product.id, 'qty': 1, 'uom_id': dozen.id}])
        self.assertEqual(doc.line_ids.price_unit, 1200.0)
        doc.action_validate()
        self.assertEqual(doc.picking_ids.state, 'done')
        self.assertEqual(self.product.with_context(warehouse_id=self.warehouse.id).qty_available, 38)
        self.assertEqual(doc.invoice_ids.amount_total, 1200.0)
        # a dozen is 12 units: 5 dozen (60) exceeds the 38 left
        big = self._delivery([{'product_id': self.product.id, 'qty': 5, 'uom_id': dozen.id}])
        with self.assertRaises(UserError):
            big.action_validate()

    def test_variants_extra_price(self):
        attribute = self.env['product.attribute'].create({
            'name': 'Size', 'value_ids': [Command.create({'name': 'S'}), Command.create({'name': 'L'})]})
        template = self.env['product.template'].create({
            'name': 'Shirt', 'type': 'consu', 'is_storable': True, 'list_price': 20.0, 'taxes_id': False,
            'attribute_line_ids': [Command.create({
                'attribute_id': attribute.id, 'value_ids': [Command.set(attribute.value_ids.ids)]})]})
        large = template.product_variant_ids.filtered(
            lambda p: 'L' in p.product_template_attribute_value_ids.mapped('name'))
        large.product_template_attribute_value_ids.price_extra = 5.0
        self.env['stock.quant']._update_available_quantity(large, self.warehouse.lot_stock_id, 10.0)
        doc = self._delivery([{'product_id': large.id, 'qty': 2}])
        self.assertEqual(doc.line_ids.price_unit, 25.0)
        doc.action_validate()
        self.assertEqual(doc.invoice_ids.amount_total, 50.0)
        self.assertEqual(doc.sale_order_id.order_line.product_id, large)

    def test_vendor_price_and_uom(self):
        self.env['product.supplierinfo'].create({
            'partner_id': self.partner.id, 'product_tmpl_id': self.product.product_tmpl_id.id,
            'min_qty': 10, 'price': 40.0})
        doc = self._receipt([{'product_id': self.product.id, 'qty': 20}])
        self.assertEqual(doc.line_ids.price_unit, 40.0)
        cheap = self._receipt([{'product_id': self.product.id, 'qty': 1}])
        self.assertEqual(cheap.line_ids.price_unit, 60.0)  # standard price below min qty
        doc.action_validate()
        self.assertEqual(doc.invoice_ids.amount_total, 800.0)
        self.assertEqual(doc.picking_ids.state, 'done')
        self.assertFalse(self.env['advance.reconciliation.report'].search(
            [('name', '=', doc.name)]).has_discrepancy)

    def test_kit(self):
        if 'mrp.bom' not in self.env:
            self.skipTest("mrp not installed")
        kit = self.env['product.product'].create({
            'name': 'Kit', 'type': 'consu', 'list_price': 300.0, 'taxes_id': False})
        self.env['mrp.bom'].create({
            'product_tmpl_id': kit.product_tmpl_id.id, 'type': 'phantom', 'product_qty': 1,
            'bom_line_ids': [Command.create({'product_id': self.product.id, 'product_qty': 2})]})
        doc = self._delivery([{'product_id': kit.id, 'qty': 3}])
        doc.action_validate()
        self.assertEqual(doc.picking_ids.state, 'done')
        self.assertEqual(self.product.with_context(warehouse_id=self.warehouse.id).qty_available, 44)
        self.assertEqual(doc.invoice_ids.amount_total, 900.0)
        self.assertFalse(self.env['advance.reconciliation.report'].search(
            [('name', '=', doc.name)]).has_discrepancy)
        big = self._delivery([{'product_id': kit.id, 'qty': 30}])  # needs 60 components
        with self.assertRaises(UserError):
            big.action_validate()

    def test_kit_purchase(self):
        if 'mrp.bom' not in self.env:
            self.skipTest("mrp not installed")
        kit = self.env['product.product'].create({
            'name': 'Kit P', 'type': 'consu', 'list_price': 300.0, 'standard_price': 100.0,
            'supplier_taxes_id': False})
        self.env['mrp.bom'].create({
            'product_tmpl_id': kit.product_tmpl_id.id, 'type': 'phantom', 'product_qty': 1,
            'bom_line_ids': [Command.create({'product_id': self.product.id, 'product_qty': 2})]})
        doc = self._receipt([{'product_id': kit.id, 'qty': 3}])
        doc.action_validate()
        self.assertEqual(self.product.with_context(warehouse_id=self.warehouse.id).qty_available, 56)
        self.assertFalse(self.env['advance.reconciliation.report'].search(
            [('name', '=', doc.name)]).has_discrepancy)

    def _promo_program(self, **rule_vals):
        return self.env['loyalty.program'].sudo().create({
            'name': 'Promo', 'program_type': 'promotion', 'applies_on': 'current',
            'trigger': rule_vals.pop('trigger', 'auto'),
            'rule_ids': [Command.create(dict({'reward_point_mode': 'order', 'minimum_amount': 100,
                                              'minimum_qty': 0}, **rule_vals))],
            'reward_ids': [Command.create({
                'reward_type': 'discount', 'discount': 10, 'discount_mode': 'percent',
                'discount_applicability': 'order', 'required_points': 1})]})

    def test_loyalty_auto_promotion(self):
        if 'loyalty.program' not in self.env:
            self.skipTest("sale_loyalty not installed")
        self._promo_program()
        doc = self._delivery([{'product_id': self.product.id, 'qty': 5}])
        doc.action_validate()
        self.assertAlmostEqual(doc.promo_amount, -50.0)
        self.assertAlmostEqual(doc.invoice_ids.amount_total, 450.0)
        self.assertEqual(doc.picking_ids.state, 'done')
        self.assertFalse(self.env['advance.reconciliation.report'].search(
            [('name', '=', doc.name)]).has_discrepancy)
        plain = self._delivery([{'product_id': self.product.id, 'qty': 5}], apply_promotions=False)
        plain.action_validate()
        self.assertEqual(plain.invoice_ids.amount_total, 500.0)

    def test_loyalty_code(self):
        if 'loyalty.program' not in self.env:
            self.skipTest("sale_loyalty not installed")
        self._promo_program(trigger='with_code', mode='with_code', code='SAVE10')
        doc = self._delivery([{'product_id': self.product.id, 'qty': 5}],
                             apply_promotions=False, coupon_codes='SAVE10')
        doc.action_validate()
        self.assertAlmostEqual(doc.invoice_ids.amount_total, 450.0)
        bad = self._delivery([{'product_id': self.product.id, 'qty': 5}], coupon_codes='NOPE')
        with self.assertRaises(UserError):
            bad.action_validate()
        self.assertEqual(bad.state, 'draft')

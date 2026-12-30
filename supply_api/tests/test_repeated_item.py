from odoo.tests import tagged

from odoo.addons.supply_api.tests.test_api import ApiCase


@tagged('post_install', '-at_install')
class TestRepeatedItem(ApiCase):
    """An item asked for twice on a supply order is two items all along: transfer, print, scan, invoice."""

    def order(self, order_type):
        self.chips_hot.barcode = '622000111'
        order = self.env['supply.order'].create({
            'partner_id': (self.customer if order_type == 'sale' else self.vendor).id, 'order_type': order_type,
            'line_ids': [(0, 0, {'product_id': self.chips_hot.id, 'qty_requested': q, 'price_unit': 10}) for q in (3, 2)]})
        if order_type == 'sale':
            self.env['stock.quant']._update_available_quantity(self.chips_hot, order._get_warehouse().lot_stock_id, 100)
        order.action_confirm()
        return order

    def test_01_two_lines_on_the_transfer_the_print_and_the_invoice(self):
        for order_type in ('sale', 'purchase'):
            order = self.order(order_type)
            picking = order.action_prepare_transfer()
            moves = picking.move_ids.sorted('line_no')
            self.assertEqual([(m.line_no, m.product_uom_qty) for m in moves], [(1, 3), (2, 2)])
            self.assertEqual(moves.supply_line_id, order.line_ids)
            self.assertFalse(any(order.line_ids.mapped('qty_unplanned')), "nothing looks forgotten")
            api = self.api(self.keeper)
            for expected in ((1, 0), (2, 0), (3, 0), (3, 1), (3, 2), (3, 3)):  # one line, then the next
                self.ok(api.picking_scan(id=picking.id, code='622000111'))
                self.assertEqual(tuple(m.quantity if m.picked else 0 for m in moves), expected)
            self.ok(api.picking_save(id=picking.id, lines=[{'move_id': moves[1].id, 'quantity': 2}]))
            picking.with_context(skip_backorder=True, skip_sms=True).button_validate()
            self.assertEqual((picking.state, order.line_ids.mapped('qty_done')), ('done', [3, 2]))
            printed = picking.move_line_ids._get_aggregated_product_quantities()
            self.assertEqual(sorted(l['quantity'] for l in printed.values()), [2, 3])
            self.assertEqual(sorted(l['qty_ordered'] for l in printed.values()), [2, 3])
            invoice = order.action_create_invoice()
            self.assertEqual([(l.line_no, l.quantity) for l in invoice.invoice_line_ids.sorted('line_no')], [(1, 3), (2, 2)])

    def test_02_a_short_delivery_keeps_the_lines_apart(self):
        order = self.order('sale')
        picking = order.action_prepare_transfer()
        first, second = picking.move_ids.sorted('line_no')
        first.write({'quantity': 1, 'picked': True})
        second.write({'quantity': 1, 'picked': True})
        self.ok(self.api(self.boss).picking_validate(id=picking.id, backorder='create'))
        rest = self.env['stock.picking'].search([('backorder_id', '=', picking.id)])
        self.assertEqual([(m.line_no, m.product_uom_qty) for m in rest.move_ids.sorted('line_no')], [(1, 2), (2, 1)])
        printed = picking.move_line_ids._get_aggregated_product_quantities()
        self.assertEqual(sorted((l['quantity'], l['qty_ordered']) for l in printed.values()), [(1, 2), (1, 3)])

    def test_03_automatic_invoice_stays_a_draft_without_approval(self):
        Order = self.env['supply.order']
        Order._set_workflow_settings({'auto_receipt': True, 'auto_invoice': True, 'auto_post_invoice': True})
        order = self.env['supply.order'].create({
            'partner_id': self.vendor.id, 'order_type': 'purchase',
            'line_ids': [(0, 0, {'product_id': self.chips_hot.id, 'qty_requested': 3, 'price_unit': 10})]})
        order.with_context(supply_draft_documents=True).action_confirm()
        self.assertEqual((order.picking_ids.state, order.invoice_ids.state), ('done', 'draft'))

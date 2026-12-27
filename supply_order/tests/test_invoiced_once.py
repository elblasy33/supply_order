from odoo.exceptions import UserError
from odoo.tests import tagged

from .test_supply_flow import SupplyCase


@tagged('post_install', '-at_install')
class TestInvoicedOnce(SupplyCase):
    """The supply order and its sales/purchase order are two doors to the same goods: one invoice."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.chips_hot.write({'invoice_policy': 'delivery', 'purchase_method': 'receive'})
        cls.chips_cheese.write({'invoice_policy': 'delivery', 'purchase_method': 'receive'})

    def delivered(self, order_type='sale', qty=10, done=None):
        order = self._order(order_type, qty=qty)
        self._validate(order.action_prepare_transfer(), qty=done)
        return order

    def post(self, move):
        move.invoice_date = '2026-12-27'
        move.action_post()

    def test_01_invoice_then_sales_order(self):
        """What happened on SUP/2026/00003."""
        order = self.delivered()
        invoice = order.action_create_invoice()
        self.post(invoice)
        so = order.action_create_sale_order()
        so.action_confirm()
        self.assertEqual((so.order_line.qty_delivered, so.order_line.qty_invoiced, so.invoice_status), (10, 10, 'invoiced'))
        self.assertEqual(so.invoice_ids, invoice)
        with self.assertRaises(UserError):
            so._create_invoices()
        self.assertEqual((invoice.state, invoice.amount_total), ('posted', 100))

    def test_02_invoice_from_the_sales_order_closes_the_supply_order(self):
        order = self.delivered(done=6)
        so = order.action_create_sale_order()
        so.action_confirm()
        invoice = so._create_invoices()
        self.assertEqual(invoice.invoice_line_ids.supply_line_id, order.line_ids)
        self.assertEqual(order.line_ids.qty_invoiced, 6)
        with self.assertRaises(UserError):
            order.action_create_invoice()
        # the rest, delivered later, is invoiced once from either side
        self._validate(order.picking_ids.filtered(lambda p: p.state not in ('done', 'cancel')))
        rest = order.action_create_invoice()
        self.assertEqual((rest.invoice_line_ids.quantity, so.order_line.qty_invoiced), (4, 10))
        self.post(invoice | rest)

    def test_03_purchases_both_ways(self):
        order = self.delivered('purchase')
        bill = order.action_create_invoice()
        self.post(bill)
        po = order.action_create_purchase_order()
        po.button_confirm()
        self.assertEqual((po.order_line.qty_received, po.order_line.qty_invoiced, po.order_line.qty_to_invoice), (10, 10, 0))
        other = self.delivered('purchase')
        po = other.action_create_purchase_order()
        po.button_confirm()
        po.action_create_invoice()
        self.assertEqual(other.line_ids.qty_invoiced, 10)
        with self.assertRaises(UserError):
            other.action_create_invoice()

    def test_04_return_is_credited_once(self):
        for from_sale in (True, False):
            order = self.delivered()
            so = order.action_create_sale_order()
            so.action_confirm()
            self.post(so._create_invoices() if from_sale else order.action_create_invoice())
            order.action_return({order.line_ids.id: 3})
            self.assertEqual((so.order_line.qty_delivered, so.order_line.qty_to_invoice), (7, -3))
            credit = order.action_create_credit_note()
            self.post(credit)
            self.assertEqual((order.line_ids.qty_invoiced, so.order_line.qty_invoiced, so.order_line.qty_to_invoice), (7, 7, 0))
            self.assertFalse(order.line_ids._get_refundable())

    def test_05_reversing_the_invoice_frees_both(self):
        order = self.delivered()
        invoice = order.action_create_invoice()
        self.post(invoice)
        so = order.action_create_sale_order()
        so.action_confirm()
        invoice._reverse_moves(cancel=True)
        self.assertEqual((order.line_ids.qty_invoiced, so.order_line.qty_invoiced), (0, 0))
        again = so._create_invoices()
        self.post(again)
        self.assertEqual((order.line_ids.qty_invoiced, so.order_line.qty_invoiced), (10, 10))

    def test_06_a_second_invoice_is_not_posted(self):
        order = self.delivered()
        invoice = order.action_create_invoice()
        self.post(invoice)
        double = invoice.copy()
        self.assertFalse(double.invoice_line_ids.supply_line_id, "a free copy belongs to no order")
        double.invoice_line_ids.supply_line_id = order.line_ids
        double.invoice_date = '2026-12-27'
        with self.assertRaisesRegex(UserError, invoice.name):
            double.action_post()
        invoice.button_draft()  # correcting the invoice itself is still possible
        invoice.action_post()

    def test_07_substituted_item(self):
        order = self._order(qty=10)
        so = order.action_create_sale_order()
        so.action_confirm()
        order.line_ids.action_substitute(self.chips_cheese, 'short')
        self._validate(order.action_prepare_transfer() if not order.picking_ids else order.picking_ids.filtered(lambda p: p.state != 'cancel'))
        invoice = order.action_create_invoice()
        self.assertEqual(invoice.invoice_line_ids.sale_line_ids.product_id, self.chips_cheese)
        self.assertEqual(so.invoice_status, 'invoiced')

    def test_08_cartons_and_pieces(self):
        box = self.env['uom.uom'].create({'name': 'Box 12', 'relative_factor': 12, 'relative_uom_id': self.chips_hot.uom_id.id})
        order = self._order(qty=24)
        self._validate(order.action_prepare_transfer())
        invoice = order.action_create_invoice()
        invoice.invoice_line_ids.write({'product_uom_id': box.id, 'quantity': 2})
        self.assertEqual(order.line_ids.qty_invoiced, 24)
        self.assertFalse(order.line_ids._get_invoiceable() or order.line_ids._get_refundable())

from odoo.exceptions import UserError
from odoo.tests import Form, new_test_user, tagged

from .test_supply_flow import SupplyCase


@tagged('post_install', '-at_install')
class TestReopen(SupplyCase):
    """An order closed before it was invoiced (SUP/2026/00002)."""

    def delivered(self, done=6):
        order = self._order(qty=10)
        self._validate(order.action_prepare_transfer(), qty=done)
        return order

    def wizard(self, action):
        return Form(self.env[action['res_model']].with_context(**action['context']))

    def test_01_closing_warns_then_reopening_lets_it_be_invoiced(self):
        order = self.delivered(done=10)
        order.line_ids.discount = 10
        form = self.wizard(order.action_open_close())
        self.assertEqual((form.uninvoiced_lines, form.uninvoiced_amount), (1, 90))
        self.assertEqual(order.state, 'confirmed', "opening the question closes nothing")
        form.save().action_apply()
        self.assertEqual((order.state, order.invoice_state), ('closed', 'to_invoice'))
        self.assertIn('90', order.message_ids.filtered(lambda m: 'invoiced' in (m.body or ''))[:1].body)
        moves = order.line_ids.move_ids
        form = self.wizard(order.action_open_reopen())
        form.reason = 'not invoiced'
        form.save().action_apply()
        self.assertEqual((order.state, order.line_ids.qty_done, order.line_ids.move_ids), ('confirmed', 10, moves))
        self.assertEqual((order.change_log_ids[0].change_type, order.change_log_ids[0].reason), ('reopen', 'not invoiced'))
        invoice = order.action_create_invoice()
        self.assertEqual(invoice.amount_total, 90)
        self.assertIs(order.action_open_close(), True, "all invoiced: closed at once")
        self.assertEqual(order.state, 'closed')

    def test_02_a_partial_order_can_go_on_after_reopening(self):
        order = self.delivered()
        order.action_create_invoice()
        order.action_close()
        order.action_reopen('more to deliver')
        self._validate(order.picking_ids.filtered(lambda p: p.state not in ('done', 'cancel')))
        self.assertEqual(order.fulfillment_state, 'done')
        self.assertEqual(order.action_create_invoice().invoice_line_ids.quantity, 4)

    def test_03_who_and_when(self):
        order = self.delivered()
        with self.assertRaises(UserError):
            order.action_reopen('not closed')
        order.action_close()
        for reason in ('', '  '):
            with self.assertRaises(UserError):
                order.action_reopen(reason)
        clerk = new_test_user(self.env, 'supply_clerk', groups='supply_order.group_supply_user,stock.group_stock_user')
        with self.assertRaises(UserError):
            order.with_user(clerk).action_reopen('let me')
        self.assertEqual(order.state, 'closed')

from odoo import _, models
from odoo.exceptions import UserError


class AccountMove(models.Model):
    _inherit = 'account.move'

    def _check_treasury_transfer(self):
        """One side of a transfer is never undone alone: the money would vanish from one treasury only."""
        if self.env.context.get('treasury_transfer_cancel') or not self.origin_payment_id:
            return
        transfer = self.env['treasury.transfer'].sudo().search([
            ('state', '=', 'posted'), '|', ('out_payment_id', 'in', self.origin_payment_id.ids),
            ('in_payment_id', 'in', self.origin_payment_id.ids)], limit=1)
        if transfer:
            raise UserError(_("This entry is one side of treasury transfer %s. Cancel the transfer instead.", transfer.name))

    def button_draft(self):
        self._check_treasury_transfer()
        return super().button_draft()

    def button_cancel(self):
        self._check_treasury_transfer()
        return super().button_cancel()

    def _reverse_moves(self, default_values_list=None, cancel=False):
        self._check_treasury_transfer()
        return super()._reverse_moves(default_values_list=default_values_list, cancel=cancel)

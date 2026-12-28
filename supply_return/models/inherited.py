from odoo import _, fields, models
from odoo.exceptions import UserError


class StockPicking(models.Model):
    _inherit = 'stock.picking'

    supply_return_id = fields.Many2one('supply.return', string='Return', index='btree_not_null', copy=False)


class StockMove(models.Model):
    _inherit = 'stock.move'

    supply_return_id = fields.Many2one('supply.return', string='Return', index='btree_not_null', copy=False,
                                       help="Set on the damaged goods taken out of the stock by a return.")
    supply_return_line_id = fields.Many2one('supply.return.line', string='Return Item', index='btree_not_null',
                                            ondelete='set null')  # copied: the parts of a kit are copies


class AccountMove(models.Model):
    _inherit = 'account.move'

    supply_return_id = fields.Many2one('supply.return', string='Return', index='btree_not_null', copy=False)

    def _check_supply_return(self):
        """The credit note and the stock of a return go together: they are undone together."""
        if self.env.context.get('supply_return_engine'):
            return
        live = self.supply_return_id.filtered(lambda r: r.state == 'validated')
        if live:
            raise UserError(_("This credit note belongs to the return %s: cancel the return, its stock and its "
                              "credit note are reversed together.", ', '.join(live.mapped('name'))))

    def button_draft(self):
        self._check_supply_return()
        return super().button_draft()

    def button_cancel(self):
        self._check_supply_return()
        return super().button_cancel()


class AccountMoveLine(models.Model):
    _inherit = 'account.move.line'

    supply_return_line_id = fields.Many2one('supply.return.line', string='Return Item', index='btree_not_null',
                                            copy=False, ondelete='set null')


class AdvanceLogisticsMixin(models.AbstractModel):
    _inherit = 'advance.logistics.mixin'

    def _alb_cancel_one(self):
        """Cancelling sends back all that was delivered: not once part of it was returned on its own."""
        returns = self.env['supply.return'].sudo().search(
            [('invoice_id', 'in', self.sudo().invoice_ids.ids), ('state', '=', 'validated')])
        if returns:
            raise UserError(_("Goods of %(document)s were returned with %(returns)s: cancel that return first.",
                              document=self.name, returns=', '.join(returns.mapped('name'))))
        return super()._alb_cancel_one()

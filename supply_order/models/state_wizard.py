from odoo import api, fields, models


class SupplyOrderStateWizard(models.TransientModel):
    """Asks before closing an order that is not fully invoiced, and for the reason of reopening one."""
    _name = 'supply.order.state.wizard'
    _description = 'Close or reopen a supply order'

    order_id = fields.Many2one('supply.order', required=True, readonly=True)
    mode = fields.Selection([('close', 'Close'), ('reopen', 'Reopen')], required=True, readonly=True)
    currency_id = fields.Many2one(related='order_id.currency_id')
    uninvoiced_lines = fields.Integer(string='Items Not Invoiced', compute='_compute_uninvoiced')
    uninvoiced_amount = fields.Monetary(string='Amount Not Invoiced', compute='_compute_uninvoiced')
    reason = fields.Char()

    @api.depends('order_id')
    def _compute_uninvoiced(self):
        for wizard in self:
            lines = wizard.order_id.line_ids
            wizard.uninvoiced_lines = len({line.id for line, _product, _qty in lines._get_invoiceable()})
            wizard.uninvoiced_amount = lines._get_uninvoiced_amount()

    def action_apply(self):
        self.ensure_one()
        if self.mode == 'close':
            self.order_id.action_close()
        else:
            self.order_id.action_reopen(self.reason)
        return {'type': 'ir.actions.act_window_close'}

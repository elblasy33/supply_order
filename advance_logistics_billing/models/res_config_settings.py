from odoo import fields, models


class ResConfigSettings(models.TransientModel):
    _inherit = 'res.config.settings'

    alb_delivery_picking_mode = fields.Selection(
        related='company_id.alb_delivery_picking_mode', readonly=False)
    alb_delivery_invoice_mode = fields.Selection(
        related='company_id.alb_delivery_invoice_mode', readonly=False)
    alb_delivery_stock_policy = fields.Selection(
        related='company_id.alb_delivery_stock_policy', readonly=False)
    alb_delivery_payment_journal_id = fields.Many2one(
        related='company_id.alb_delivery_payment_journal_id', readonly=False,
        domain="[('type', 'in', ('bank', 'cash', 'credit')), ('company_id', '=', company_id)]")
    alb_receipt_picking_mode = fields.Selection(
        related='company_id.alb_receipt_picking_mode', readonly=False)
    alb_receipt_invoice_mode = fields.Selection(
        related='company_id.alb_receipt_invoice_mode', readonly=False)
    alb_receipt_payment_journal_id = fields.Many2one(
        related='company_id.alb_receipt_payment_journal_id', readonly=False,
        domain="[('type', 'in', ('bank', 'cash', 'credit')), ('company_id', '=', company_id)]")

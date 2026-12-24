from odoo import fields, models

_PICKING_MODES = [('draft', 'Draft'), ('waiting', 'Waiting'), ('done', 'Validated (Done)')]
_INVOICE_MODES = [('draft', 'Draft'), ('posted', 'Posted')]
_STOCK_POLICIES = [
    ('block', 'Block validation'),
    ('allow', 'Allow (transfer may stay waiting / go negative)'),
]


class ResCompany(models.Model):
    _inherit = 'res.company'

    # -- Pre-Delivery ---------------------------------------------------
    alb_delivery_picking_mode = fields.Selection(
        _PICKING_MODES, string='Generated Deliveries State', default='waiting', required=True)
    alb_delivery_invoice_mode = fields.Selection(
        _INVOICE_MODES, string='Generated Customer Invoices State', default='posted', required=True)
    alb_delivery_stock_policy = fields.Selection(
        _STOCK_POLICIES, string='Insufficient Stock Policy', default='block', required=True)
    alb_delivery_payment_journal_id = fields.Many2one(
        'account.journal', string='Default Customer Payment Journal',
        domain="[('type', 'in', ('bank', 'cash', 'credit')), ('company_id', '=', id)]", check_company=True)

    # -- Pre-Receipt ----------------------------------------------------
    alb_receipt_picking_mode = fields.Selection(
        _PICKING_MODES, string='Generated Receipts State', default='waiting', required=True)
    alb_receipt_invoice_mode = fields.Selection(
        _INVOICE_MODES, string='Generated Vendor Bills State', default='posted', required=True)
    alb_receipt_payment_journal_id = fields.Many2one(
        'account.journal', string='Default Vendor Payment Journal',
        domain="[('type', 'in', ('bank', 'cash', 'credit')), ('company_id', '=', id)]", check_company=True)

from odoo import fields, models

_LINK = dict(copy=False, index='btree_not_null', ondelete='set null', readonly=True)


class SaleOrder(models.Model):
    _inherit = 'sale.order'

    advance_delivery_id = fields.Many2one('advance.delivery', string='Pre-Delivery', **_LINK)


class PurchaseOrder(models.Model):
    _inherit = 'purchase.order'

    advance_receipt_id = fields.Many2one('advance.receipt', string='Pre-Receipt', **_LINK)


class StockPicking(models.Model):
    _inherit = 'stock.picking'

    advance_delivery_id = fields.Many2one('advance.delivery', string='Pre-Delivery', **_LINK)
    advance_receipt_id = fields.Many2one('advance.receipt', string='Pre-Receipt', **_LINK)


class AccountMove(models.Model):
    _inherit = 'account.move'

    advance_delivery_id = fields.Many2one('advance.delivery', string='Pre-Delivery', **_LINK)
    advance_receipt_id = fields.Many2one('advance.receipt', string='Pre-Receipt', **_LINK)


class AccountPayment(models.Model):
    _inherit = 'account.payment'

    advance_delivery_id = fields.Many2one('advance.delivery', string='Pre-Delivery', **_LINK)
    advance_receipt_id = fields.Many2one('advance.receipt', string='Pre-Receipt', **_LINK)

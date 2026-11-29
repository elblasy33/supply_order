from odoo import api, Command, fields, models, _
from odoo.exceptions import ValidationError


class TradeLotLine(models.AbstractModel):
    """Lot/serial chosen on a sales or purchase order line (by scanning it), carried to the transfer."""
    _name = 'trade.lot.line'
    _description = 'Lot on an order line'

    lot_id = fields.Many2one('stock.lot', string='Lot/Serial', domain="[('product_id', '=', product_id)]",
                             check_company=True, copy=False)
    lot_name = fields.Char(string='New Lot Name', copy=False,
                           help="Lot number to create at reception, when the lot does not exist yet.")

    @api.constrains('lot_id', 'product_id')
    def _check_lot_product(self):
        for line in self.filtered('lot_id'):
            if line.lot_id.product_id != line.product_id:
                raise ValidationError(_("Lot %(lot)s belongs to %(lot_product)s, not to %(product)s.",
                                        lot=line.lot_id.name, lot_product=line.lot_id.product_id.display_name,
                                        product=line.product_id.display_name))


class SaleOrderLine(models.Model):
    _inherit = ['sale.order.line', 'trade.lot.line']
    _name = 'sale.order.line'


class PurchaseOrderLine(models.Model):
    _inherit = ['purchase.order.line', 'trade.lot.line']
    _name = 'purchase.order.line'


# Scanning on sales/purchase orders, like supply orders: one line per lot, a scanned lot number fills the
# line of its item still without a lot, and on purchases an unknown code after a tracked item is its new lot
# number. At confirmation the lots go onto the delivery/receipt. (Plain functions shared by both models, so
# they sit in each class itself and win over barcode.scan.mixin.)

def _scan_line_matches(self, line, product, lot):
    return line.product_id == product and (line.lot_id == lot if lot else not line.lot_id)


def _scan_line_vals(self, product, lot):
    vals = {self._scan_product_field: product.id, self._scan_qty_field: 1.0}
    if lot:
        vals['lot_id'] = lot.id
    return vals


def _scan_add_lot(self, lots):
    lines = self.order_line.filtered(lambda l: l.product_id)
    pending = lines.filtered(lambda l: not l.lot_id and not l.lot_name)
    if len(lots) > 1:
        lots = lots.filtered(lambda l: l.product_id in pending.product_id)
        if len(lots) != 1:
            return self._scan_warning(_("This lot number exists for several items: scan the item first."))
    lot = lots
    line = pending.filtered(lambda l: l.product_id == lot.product_id and l.product_id.tracking)[:1]
    if line:
        line.lot_id = lot
        return
    same = lines.filtered(lambda l: l.lot_id == lot)[:1]
    if same:
        if lot.product_id.tracking == 'serial':
            return self._scan_warning(_("Serial number %s was already scanned.", lot.name))
        if self._scan_increment():
            same[self._scan_qty_field] += 1
            return
    self.order_line = [Command.create(self._scan_line_vals(lot.product_id, lot))]


def _apply_line_lots(self):
    """Put the lots chosen on the lines onto the open moves of the order's transfers."""
    for line in self.order_line.filtered(lambda l: l.lot_id or l.lot_name):
        for move in line.move_ids.filtered(lambda m: m.state not in ('done', 'cancel')):
            if line.lot_id and move.picking_code == 'outgoing':
                move.lot_ids = [Command.set(line.lot_id.ids)]
            else:
                for move_line in move.move_line_ids:
                    if line.lot_id:
                        move_line.lot_id = line.lot_id
                    else:
                        move_line.lot_name = line.lot_name


class SaleOrder(models.Model):
    _inherit = 'sale.order'

    _scan_line_matches = _scan_line_matches
    _scan_line_vals = _scan_line_vals
    _scan_add_lot = _scan_add_lot
    _apply_line_lots = _apply_line_lots

    def action_confirm(self):
        res = super().action_confirm()
        self._apply_line_lots()
        return res


class PurchaseOrder(models.Model):
    _inherit = 'purchase.order'

    _scan_line_matches = _scan_line_matches
    _scan_line_vals = _scan_line_vals
    _scan_add_lot = _scan_add_lot
    _apply_line_lots = _apply_line_lots

    def _scan_unknown(self, value):
        line = self.order_line.filtered(lambda l: l.product_id.tracking and not l.lot_id and not l.lot_name)[-1:]
        if line:
            line.lot_name = value
            return
        return super()._scan_unknown(value)

    def button_confirm(self):
        res = super().button_confirm()
        self._apply_line_lots()
        return res

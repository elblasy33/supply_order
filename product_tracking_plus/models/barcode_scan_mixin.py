from odoo import api, Command, fields, models, _
from odoo.tools import float_is_zero


class BarcodeScanMixin(models.AbstractModel):
    """A scan field for document forms: a keyboard-wedge scanner types the code and Enter, the
    document adds the product (or raises its quantity) and the field is cleared, still focused."""
    _name = 'barcode.scan.mixin'
    _description = 'Barcode scanning field for document forms'

    _scan_lines_field = None
    _scan_product_field = 'product_id'
    _scan_qty_field = None
    _scan_uom_field = 'uom_id'

    scan_input = fields.Char(string='Scan', store=False, copy=False,
                             help="Scan a product barcode (or a lot number on supply orders), then Enter.")

    # lookups -------------------------------------------------------------
    def _scan_find_product(self, value):
        Product = self.env['product.product']
        return Product.search([('barcode', '=', value)], limit=1) or Product.search([('default_code', '=', value)], limit=1)

    def _scan_find_packaging(self, value):
        """The barcode of a packaging (carton, box…) set on an item: ``product.uom`` = item + unit."""
        packaging = self.env['product.uom'].search([('barcode', '=', value)], limit=1)
        return packaging if packaging.product_id.active else packaging.browse()

    def _scan_find_lot(self, value):
        return self.env['stock.lot'].search([('name', '=', value)])

    # onchange entry point --------------------------------------------------
    @api.onchange('scan_input')
    def _onchange_scan_input(self):
        value = (self.scan_input or '').strip()
        self.scan_input = False
        if not value:
            return
        return self._scan_process(value)

    def _scan_warning(self, message):
        return {'warning': {'title': _("Scan"), 'message': message}}

    def _scan_process(self, value):
        product = self._scan_find_product(value)
        if product:
            return self._scan_add_product(product)
        packaging = self._scan_find_packaging(value)
        if packaging:
            return self._scan_add_product(packaging.product_id, uom=packaging.uom_id)
        lots = self._scan_find_lot(value)
        if lots:
            return self._scan_add_lot(lots)
        return self._scan_unknown(value)

    def _scan_unknown(self, value):
        return self._scan_warning(_("Nothing found for “%s”: unknown barcode or lot number.", value))

    def _scan_add_lot(self, lots):
        return self._scan_warning(_("Lot numbers can be scanned on supply orders only."))

    # line handling ---------------------------------------------------------
    def _scan_increment(self):
        return (self.company_id or self.env.company).supply_barcode_increment

    def _scan_line_matches(self, line, product, lot):
        return line[self._scan_product_field] == product

    def _scan_line_vals(self, product, lot):
        return {self._scan_product_field: product.id, self._scan_qty_field: 1.0}

    def _scan_add_product(self, product, lot=None, uom=None):
        """One more ``uom`` of the item (its own unit unless a packaging was scanned). A line in another unit takes
        it when it is a whole number there (a carton = 12 pieces); a piece never becomes a carton: it gets its line."""
        uom = uom or product.uom_id
        lines = self[self._scan_lines_field].filtered(lambda l: self._scan_line_matches(l, product, lot))
        line = lines.filtered(lambda l: l[self._scan_uom_field] == uom)[:1]
        added = 1.0
        if not line:
            for other in lines.filtered(lambda l: l[self._scan_uom_field]._has_common_reference(uom)):
                qty = uom._compute_quantity(1.0, other[self._scan_uom_field], round=False)
                if qty >= 1 and float_is_zero(qty - round(qty), precision_digits=6):
                    line, added = other, round(qty)
                    break
        if line and self._scan_increment():
            line[self._scan_qty_field] += added
        else:
            vals = dict(self._scan_line_vals(product, lot), **{self._scan_uom_field: uom.id})
            self[self._scan_lines_field] = [Command.create(vals)]


class SaleOrder(models.Model):
    _inherit = ['sale.order', 'barcode.scan.mixin']
    _name = 'sale.order'
    _scan_lines_field = 'order_line'
    _scan_qty_field = 'product_uom_qty'
    _scan_uom_field = 'product_uom_id'


class PurchaseOrder(models.Model):
    _inherit = ['purchase.order', 'barcode.scan.mixin']
    _name = 'purchase.order'
    _scan_lines_field = 'order_line'
    _scan_qty_field = 'product_qty'

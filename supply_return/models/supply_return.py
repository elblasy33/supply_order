from collections import defaultdict

from odoo import _, api, Command, fields, models
from odoo.exceptions import UserError
from odoo.tools import float_compare, float_is_zero

from odoo.addons.supply_order.models.unit_tools import to_whole_units

DIGITS = 4


def _positive(qty):
    return float_compare(qty, 0, precision_digits=DIGITS) > 0


class SupplyReturn(models.Model):
    """Goods a customer gives back, or that go back to a vendor.

    Nothing happens while it is a draft. Validating it moves the stock and posts the credit note in one
    transaction; cancelling it reverses both.
    """
    _name = 'supply.return'
    _description = 'Sales / Purchase Return'
    _inherit = ['mail.thread', 'external.user.stamp']
    _order = 'date desc, id desc'

    name = fields.Char(string='Reference', default='New', copy=False, readonly=True, index=True)
    kind = fields.Selection([('sale', 'Sales Return'), ('purchase', 'Purchase Return')], required=True,
                            default='sale', index=True)
    state = fields.Selection([('draft', 'Draft'), ('validated', 'Validated'), ('cancelled', 'Cancelled')],
                             default='draft', copy=False, tracking=True, index=True)
    partner_id = fields.Many2one('res.partner', string='Partner', required=True, tracking=True, index=True)
    company_id = fields.Many2one('res.company', required=True, default=lambda self: self.env.company, index=True)
    currency_id = fields.Many2one('res.currency', compute='_compute_currency_id', store=True)
    date = fields.Date(required=True, default=fields.Date.context_today, tracking=True)
    warehouse_id = fields.Many2one('stock.warehouse', string='Warehouse', required=True, check_company=True,
                                   default=lambda self: self._default_warehouse())
    invoice_id = fields.Many2one(
        'account.move', string='From Invoice', check_company=True, index='btree_not_null', copy=False,
        domain="[('state', '=', 'posted'), ('partner_id', 'child_of', partner_id),"
               " ('move_type', '=', kind == 'sale' and 'out_invoice' or 'in_invoice')]",
        help="Items and prices come from it, and no more than what is left on it can be returned.")
    reason = fields.Char(required=True, tracking=True)
    line_ids = fields.One2many('supply.return.line', 'return_id', string='Items', copy=True)
    amount_discount = fields.Monetary(
        string='Share of Invoice Discount', compute='_compute_amounts', store=True,
        help="A discount written as a line of its own on the invoice: these goods were paid for less their share of it.")
    amount_untaxed = fields.Monetary(compute='_compute_amounts', store=True)
    amount_tax = fields.Monetary(compute='_compute_amounts', store=True)
    amount_total = fields.Monetary(compute='_compute_amounts', store=True, tracking=True)
    picking_ids = fields.One2many('stock.picking', 'supply_return_id', string='Transfers')
    scrap_move_ids = fields.One2many('stock.move', 'supply_return_id', string='Damaged Goods')
    credit_note_ids = fields.One2many('account.move', 'supply_return_id', string='Credit Notes')

    @api.model
    def _default_warehouse(self):
        """The only warehouse; with several one must be chosen, a wrong one would move the wrong stock."""
        found = self.env['stock.warehouse'].search([('company_id', '=', self.env.company.id)], limit=2)
        return found if len(found) == 1 else False

    @api.depends('invoice_id', 'company_id')
    def _compute_currency_id(self):
        for rec in self:
            rec.currency_id = rec.invoice_id.currency_id or rec.company_id.currency_id

    @api.depends('line_ids.price_subtotal', 'line_ids.price_total', 'invoice_id')
    def _compute_amounts(self):
        for rec in self:
            shares = [line.tax_ids.compute_all(price, rec.currency_id, 1.0, product=line.product_id, partner=rec.partner_id)
                      for line, price in rec._discount_shares()]
            rec.amount_discount = -sum(share['total_excluded'] for share in shares)
            rec.amount_untaxed = sum(rec.line_ids.mapped('price_subtotal')) - rec.amount_discount
            rec.amount_total = sum(rec.line_ids.mapped('price_total')) + sum(share['total_included'] for share in shares)
            rec.amount_tax = rec.amount_total - rec.amount_untaxed

    @api.model
    def _invoice_discounts(self, invoice):
        """(discount lines of ``invoice``, what they were taken off): lines of their own below zero, down payments apart."""
        lines = invoice.invoice_line_ids.filtered(lambda l: l.display_type == 'product')
        discounts = lines.filtered(
            lambda l: l.price_subtotal < 0 and l.product_id.type != 'consu' and not l.is_downpayment)
        return discounts, sum(l.price_subtotal for l in lines if l.price_subtotal > 0)

    def _discount_shares(self):
        """[(discount line of the invoice, its price for the goods returned)], below zero."""
        self.ensure_one()
        discounts, base = self._invoice_discounts(self.invoice_id)
        if not discounts or not base:
            return []
        part = sum(self.line_ids.mapped('price_subtotal')) / base
        return [(line, self.currency_id.round(line.price_unit * line.quantity * (1 - line.discount / 100.0) * part))
                for line in discounts]

    # ---- ORM -----------------------------------------------------------------------------------
    @api.model_create_multi
    def create(self, vals_list):
        for vals in vals_list:
            if vals.get('name', 'New') == 'New':
                kind = vals.get('kind') or self.default_get(['kind'])['kind']
                vals['name'] = self.env['ir.sequence'].next_by_code('supply.return.%s' % kind) or 'New'
        return super().create(vals_list)

    CONTENT = {'kind', 'partner_id', 'company_id', 'date', 'warehouse_id', 'invoice_id', 'reason', 'line_ids'}

    def write(self, vals):
        if self.CONTENT & set(vals):
            self._check_draft()
        return super().write(vals)

    def _check_draft(self):
        locked = self.filtered(lambda r: r.state != 'draft')
        if locked:
            raise UserError(_("%s can no longer be changed: only a draft can.", ', '.join(locked.mapped('name'))))

    @api.ondelete(at_uninstall=False)
    def _unlink_only_drafts(self):
        if any(r.state != 'draft' for r in self):
            raise UserError(_("Only a draft can be deleted."))

    # ---- what can still be returned ----------------------------------------------------------------
    @api.model
    def _returnable(self, invoice):
        """{invoice line: quantity, in its unit, that can still be returned} for the goods of ``invoice``.

        What was already credited is taken off, whichever way the credit note was made; and for goods of an
        order, no more than what is still with the partner (delivered or received, less what came back).
        """
        invoice_lines = invoice.invoice_line_ids.filtered(
            lambda l: l.display_type == 'product' and l.product_id.type == 'consu' and l.quantity > 0)
        ours = self.env['account.move.line'].search([
            ('supply_return_line_id.invoice_line_id', 'in', invoice_lines.ids), ('parent_state', '!=', 'cancel')])
        mine, by_product = defaultdict(float), defaultdict(float)
        for line in ours:
            source = line.supply_return_line_id.invoice_line_id
            mine[source] += line.product_uom_id._compute_quantity(line.quantity, source.product_uom_id, round=False)
        others = invoice.reversal_move_ids.filtered(lambda m: m.state != 'cancel').invoice_line_ids.filtered(
            lambda l: l.display_type == 'product' and not l.supply_return_line_id)
        for line in others:
            by_product[line.product_id] += line.product_uom_id._compute_quantity(
                line.quantity, line.product_id.uom_id, round=False)
        left, with_partner = {}, {}
        for line in invoice_lines:
            product, uom = line.product_id, line.product_uom_id
            qty = line.quantity - mine[line]
            credited = min(max(qty, 0.0), product.uom_id._compute_quantity(by_product[product], uom, round=False))
            by_product[product] -= uom._compute_quantity(credited, product.uom_id, round=False)
            qty -= credited
            key, limit = self._order_limit(line)
            if key:  # counted in the item's own unit
                with_partner.setdefault(key, limit)
                qty = min(qty, product.uom_id._compute_quantity(with_partner[key], uom, round=False))
                with_partner[key] -= uom._compute_quantity(max(qty, 0.0), product.uom_id, round=False)
            left[line] = qty if _positive(qty) else 0.0
        return left

    @api.model
    def _order_limit(self, line):
        """(key, quantity in the item's unit) of what the order behind an invoice line has both invoiced and moved.

        Added up here, not read from the order: its own figures are rounded to hundredths of a carton."""
        product = line.product_id
        supply, sale, purchase = line.supply_line_id, line.sale_line_ids[:1], line.purchase_line_id
        if supply:
            source, bills = supply, supply.invoice_line_ids
        elif sale and sale.qty_delivered_method == 'stock_move':
            source, bills = sale, sale.invoice_lines
        elif purchase and purchase.qty_received_method == 'stock_moves':
            source, bills = purchase, purchase.invoice_lines
        else:
            return None, 0.0
        unit = product.uom_id
        invoiced = sum(
            b.product_uom_id._compute_quantity(b.quantity, unit, round=False) * (-1 if b.move_type.endswith('refund') else 1)
            for b in bills if b.parent_state != 'cancel' and b.product_id == product)
        moves = source.move_ids.filtered(lambda m: m.state == 'done' and m.product_id == product)
        if not moves and not supply:  # a kit: its parts moved, the order knows how many kits that makes
            done = sale.qty_delivered if source == sale else purchase.qty_received
            return (source, product), min(invoiced, (sale.product_uom_id if source == sale else purchase.uom_id)._compute_quantity(
                done, unit, round=False))
        out = 'customer' if line.move_type.startswith('out_') else 'supplier'
        moved = 0.0
        for move in moves:
            qty = move.uom_id._compute_quantity(move.quantity, unit, round=False)
            ends = (move.location_id.usage, move.location_dest_id.usage)
            towards = ends[1] == out if out == 'customer' else ends[0] == out
            moved += qty if towards else -qty if out in ends else 0.0
        return (source, product), min(invoiced, moved)

    def action_fill_from_invoice(self):
        """Put on the draft everything that is left on its invoice."""
        for rec in self:
            rec._check_draft()
            if not rec.invoice_id:
                raise UserError(_("Choose the invoice first."))
            rec.line_ids = [Command.clear()] + [Command.create(dict(
                rec._invoice_line_vals(line, line.product_uom_id), quantity=qty,
            )) for line, qty in self._returnable(rec.invoice_id).items() if qty]
            if not rec.line_ids:
                raise UserError(_("Nothing is left to return on %s.", rec.invoice_id.name))
        return True

    @api.model
    def _invoice_line_vals(self, line, uom):
        """Item, price and taxes of an invoice line, the price being that of ``uom``."""
        return {
            'invoice_line_id': line.id, 'product_id': line.product_id.id, 'uom_id': uom.id,
            'price_unit': line.product_uom_id._compute_price(line.price_unit, uom), 'discount': line.discount,
            'tax_ids': [Command.set(line.tax_ids.ids)],
        }

    # ---- validation ----------------------------------------------------------------------------------
    def action_validate(self):
        for rec in self:
            with self.env.cr.savepoint():
                rec.lock_for_update()
                if rec.state != 'draft':
                    raise UserError(_("%s is no longer a draft.", rec.name))
                rec._check_ready()
                picking = rec._make_transfer()
                rec._write_off_damaged(picking)
                credit = rec._make_credit_note()
                rec.state = 'validated'
                rec.message_post(body=_("Validated: %(transfer)s, %(credit)s.", transfer=picking.name, credit=credit.display_name))
        return True

    def _check_ready(self):
        self.ensure_one()
        if not self.line_ids:
            raise UserError(_("Add at least one item."))
        for line in self.line_ids:
            item = line.product_id.display_name
            if not _positive(line.quantity):
                raise UserError(_("%s: the quantity must be greater than zero.", item))
            if line.product_id.type != 'consu':
                raise UserError(_("%s is a service: it cannot be returned.", item))
            if float_compare(line.qty_damaged, line.quantity, precision_digits=DIGITS) > 0 or line.qty_damaged < 0:
                raise UserError(_("%s: the damaged quantity cannot be more than the returned one.", item))
            if not line.invoice_line_id and line.price_unit <= 0:
                raise UserError(_("%s has no price: write the price it is returned at.", item))
        if self.invoice_id:
            self.invoice_id.lock_for_update()
            self._check_invoice()

    def _check_invoice(self):
        invoice = self.invoice_id
        if invoice.state != 'posted' or invoice.move_type != ('out_invoice' if self.kind == 'sale' else 'in_invoice'):
            raise UserError(_("%s is not a posted invoice of this kind.", invoice.display_name))
        if invoice.commercial_partner_id != self.partner_id.commercial_partner_id:
            raise UserError(_("%(invoice)s is not an invoice of %(partner)s.", invoice=invoice.name,
                              partner=self.partner_id.display_name))
        left = self._returnable(invoice)
        for source, lines in self.line_ids.grouped('invoice_line_id').items():
            if not source or source.move_id != invoice or any(l.product_id != source.product_id for l in lines):
                raise UserError(_("%(item)s is not an item of %(invoice)s.",
                                  item=lines[0].product_id.display_name, invoice=invoice.name))
            unit = source.product_id.uom_id
            asked = sum(l.uom_id._compute_quantity(l.quantity, unit, round=False) for l in lines)
            # a third of a carton is written 0.33: that is 4 pieces, not 3.96
            if float_compare(asked, to_whole_units(source.product_uom_id, left.get(source, 0.0), unit),
                             precision_digits=DIGITS) > 0:
                raise UserError(_("%(item)s: only %(left)s %(unit)s can still be returned from %(invoice)s.",
                                  item=source.product_id.display_name, left=round(left.get(source, 0.0), 4),
                                  unit=source.product_uom_id.name, invoice=invoice.name))

    # ---- stock -----------------------------------------------------------------------------------------
    def _make_transfer(self):
        """One done transfer for the whole return."""
        self.ensure_one()
        sale, warehouse = self.kind == 'sale', self.warehouse_id
        shelf = warehouse.lot_stock_id
        partner_location = self.partner_id.property_stock_customer if sale else self.partner_id.property_stock_supplier
        source, dest = (partner_location, shelf) if sale else (shelf, partner_location)
        if not sale:
            self._check_stock({l: l.quantity for l in self.line_ids})
        picking = self.env['stock.picking'].create({
            'picking_type_id': (warehouse.in_type_id if sale else warehouse.out_type_id).id,
            'partner_id': self.partner_id.id, 'location_id': source.id, 'location_dest_id': dest.id,
            'origin': ' / '.join(filter(None, [self.name, self.invoice_id.name])), 'supply_return_id': self.id,
        })
        vals_list, taken = [], defaultdict(float)
        for line in self.line_ids:
            for origin, qty in line._split_on_moves(taken):
                vals_list.append({
                    'picking_id': picking.id, 'company_id': self.company_id.id, 'product_id': line.product_id.id,
                    'product_uom_qty': qty, 'uom_id': origin.uom_id.id or line.uom_id.id,
                    'location_id': source.id, 'location_dest_id': dest.id, 'to_refund': True,
                    'supply_return_line_id': line.id, 'warehouse_id': warehouse.id,
                    'origin_returned_move_id': origin.id, 'rule_id': origin.rule_id.id,
                    **line._order_links(origin),
                })
        self.env['stock.move'].create(vals_list)
        picking.move_ids._action_confirm(merge=False)
        if not sale:
            picking.action_assign()
        for move in picking.move_ids:
            if move.product_id.tracking not in (False, 'none'):
                move.supply_return_line_id._set_lots(move)
            else:
                move.quantity = move.product_uom_qty
            move.picked = True
        self._finish(picking)
        return picking

    def _finish(self, picking):
        result = picking.with_context(skip_backorder=True, skip_sms=True, skip_expired=True).button_validate()
        if isinstance(result, dict) or picking.state != 'done':
            raise UserError(_("Transfer %s could not be finished: check the quantities and the lot numbers.", picking.name))

    def _check_stock(self, quantities):
        """The goods must really be there. ``quantities``: {line: quantity in its unit}."""
        needed = defaultdict(float)
        for line, qty in quantities.items():
            if line.product_id.is_storable:
                needed[line.product_id, line._lot()] += line.uom_id._compute_quantity(qty, line.product_id.uom_id, round=False)
        Quant, shelf = self.env['stock.quant'], self.warehouse_id.lot_stock_id
        for (product, lot), qty in needed.items():
            if lot:
                there = Quant._get_available_quantity(product, shelf, lot_id=lot)
            else:
                there = product.with_context(warehouse_id=self.warehouse_id.id).free_qty
            if float_compare(qty, there, precision_digits=DIGITS) > 0:
                raise UserError(_("%(item)s: only %(there)s %(unit)s available in %(warehouse)s.",
                                  item=product.display_name, there=round(max(there, 0.0), 4), unit=product.uom_id.name,
                                  warehouse=self.warehouse_id.name))

    def _write_off_damaged(self, picking):
        """Damaged goods come in with the others, then leave the saleable stock at once."""
        for line in self.line_ids.filtered(lambda l: _positive(l.qty_damaged)):
            left = to_whole_units(line.uom_id, line.qty_damaged, line.product_id.uom_id)
            for ml in picking.move_line_ids.filtered(
                    lambda m: m.move_id.supply_return_line_id == line and m.product_id == line.product_id):
                qty = min(left, ml.quantity_product_uom)
                if not _positive(qty):
                    continue
                left -= qty
                self._move_done({
                    'is_scrap': True, 'location_id': ml.location_dest_id.id,
                    'location_dest_id': self.company_id.scrap_location_id.id,
                    'supply_return_id': self.id, 'origin': self.name,
                }, ml.product_id, qty, ml.lot_id)
            if _positive(left):  # a kit: its parts are counted on their own
                raise UserError(_("%s is a kit: return its parts to mark them as damaged.", line.product_id.display_name))

    def _move_done(self, vals, product, qty, lot):
        """A done move outside any transfer, in the unit of the item."""
        move = self.env['stock.move'].create({
            'company_id': self.company_id.id, 'product_id': product.id, 'uom_id': product.uom_id.id,
            'product_uom_qty': qty, **vals})
        self.env['stock.move.line'].create(dict(move._prepare_move_line_vals(), quantity=qty, lot_id=lot.id))
        if move.is_scrap:
            move._action_scrap()
        else:
            move.picked = True
            move._action_done()
        if move.state != 'done':
            raise UserError(_("The stock of %s could not be moved.", product.display_name))
        return move

    # ---- accounts ---------------------------------------------------------------------------------------
    def _make_credit_note(self):
        """A posted credit note: Odoo sets it against the invoice, or leaves it on the partner's account.
        With ``supply_draft_documents`` in the context it stays a draft for whoever may approve it."""
        self.ensure_one()
        invoice = self.invoice_id
        move = self.env['account.move'].create({
            'move_type': 'out_refund' if self.kind == 'sale' else 'in_refund',
            'partner_id': (invoice.partner_id or self.partner_id).id, 'company_id': self.company_id.id,
            'currency_id': self.currency_id.id, 'invoice_date': self.date, 'date': self.date,
            'invoice_origin': ' / '.join(filter(None, [self.name, invoice.name])),
            'ref': '%s - %s' % (self.name, self.reason),
            'reversed_entry_id': invoice.id, 'supply_return_id': self.id, 'supply_order_id': invoice.supply_order_id.id,
            'invoice_line_ids': [Command.create(line._credit_vals()) for line in self.line_ids] + [Command.create({
                'name': _("Share of the discount of %s", invoice.name), 'product_id': line.product_id.id, 'quantity': 1,
                'price_unit': price, 'tax_ids': [Command.set(line.tax_ids.ids)], 'account_id': line.account_id.id,
                'analytic_distribution': line.analytic_distribution,
            }) for line, price in self._discount_shares() if price],
        })
        if not self.env.context.get('supply_draft_documents'):
            move.action_post()
        return move

    # ---- cancellation -------------------------------------------------------------------------------------
    def action_cancel(self):
        for rec in self:
            with self.env.cr.savepoint():
                rec.lock_for_update()
                if rec.state != 'validated':
                    raise UserError(_("%s is not validated: there is nothing to cancel.", rec.name))
                if rec.kind == 'sale':  # what came in may have been sold since
                    rec._check_stock({l: l.quantity - l.qty_damaged for l in rec.line_ids})
                credits = rec.credit_note_ids.with_context(supply_return_engine=True)
                credits.filtered(lambda m: m.state == 'posted').button_draft()
                credits.filtered(lambda m: m.state != 'cancel').button_cancel()
                for scrap in rec.scrap_move_ids.filtered(lambda m: m.is_scrap and m.state == 'done'):
                    for ml in scrap.move_line_ids:
                        rec._move_done({
                            'location_id': ml.location_dest_id.id, 'location_dest_id': ml.location_id.id,
                            'origin_returned_move_id': scrap.id, 'supply_return_id': rec.id,
                            'origin': _("Cancellation of %s", rec.name),
                        }, ml.product_id, ml.quantity_product_uom, ml.lot_id)
                for picking in rec.picking_ids.filtered(lambda p: p.state == 'done' and not p.return_id):
                    rec._undo_transfer(picking)
                rec.state = 'cancelled'
        return True

    def _undo_transfer(self, picking):
        back = picking._create_return()
        for move in back.move_ids:
            origin = move.origin_returned_move_id
            move.write({
                'product_uom_qty': origin.quantity, 'to_refund': True, 'rule_id': origin.rule_id.id,
                'warehouse_id': origin.warehouse_id.id, 'sale_line_id': origin.sale_line_id.id,
                'purchase_line_id': origin.purchase_line_id.id, 'supply_line_id': origin.supply_line_id.id,
                'supply_return_line_id': origin.supply_return_line_id.id,
            })
        back.write({'supply_return_id': self.id, 'origin': _("Cancellation of %s", self.name)})
        back.move_ids._action_confirm(merge=False)
        if self.kind == 'sale':
            back.action_assign()
        for move in back.move_ids:
            origin_lines = move.origin_returned_move_id.move_line_ids
            if self.kind == 'sale' and not origin_lines.lot_id:
                move.quantity = move.product_uom_qty
            else:
                move.move_line_ids.unlink()
                for ml in origin_lines:
                    if self.kind == 'sale':
                        self._take_lot(move, ml.lot_id, ml.quantity_product_uom)
                    else:
                        self.env['stock.move.line'].create(dict(
                            move._prepare_move_line_vals(), quantity=ml.quantity, uom_id=ml.uom_id.id,
                            lot_id=ml.lot_id.id, location_dest_id=ml.location_id.id))
            move.picked = True
        self._finish(back)

    def _take_lot(self, move, lot, qty):
        """Take ``qty`` (in the item's unit) of a lot out of the stock, from the shelves where it is."""
        product = move.product_id
        for quant in self.env['stock.quant']._gather(product, move.location_id, lot_id=lot, strict=False):
            part = min(qty, quant.quantity - quant.reserved_quantity)
            if quant.lot_id == lot and _positive(part):
                self.env['stock.move.line'].create(dict(
                    move._prepare_move_line_vals(), quantity=part, uom_id=product.uom_id.id, lot_id=lot.id,
                    location_id=quant.location_id.id))
                qty -= part
        if _positive(qty):
            raise UserError(_("%(item)s: there is not enough of lot %(lot)s in stock.", item=product.display_name, lot=lot.name))


class SupplyReturnLine(models.Model):
    _name = 'supply.return.line'
    _description = 'Sales / Purchase Return Item'
    _order = 'return_id, sequence, id'

    return_id = fields.Many2one('supply.return', required=True, ondelete='cascade', index=True)
    company_id = fields.Many2one(related='return_id.company_id', store=True)
    currency_id = fields.Many2one(related='return_id.currency_id')
    sequence = fields.Integer(default=10)
    invoice_line_id = fields.Many2one('account.move.line', string='Invoice Line', index='btree_not_null', copy=False)
    product_id = fields.Many2one('product.product', string='Item', required=True,
                                 domain="[('type', '=', 'consu')]")
    quantity = fields.Float(digits='Product Unit', default=1.0, required=True)
    qty_damaged = fields.Float(string='Of Which Damaged', digits='Product Unit',
                               help="These do not go back to the stock that can be sold.")
    uom_id = fields.Many2one('uom.uom', string='Unit', compute='_compute_uom_id', store=True, readonly=False,
                             required=True, precompute=True)
    price_unit = fields.Float(string='Price', min_display_digits='Product Price')
    discount = fields.Float(string='Disc.%', digits='Discount')
    tax_ids = fields.Many2many('account.tax', string='Taxes')
    lot_name = fields.Char(string='Lot/Serial Number')
    price_subtotal = fields.Monetary(compute='_compute_amounts', store=True, string='Subtotal')
    price_total = fields.Monetary(compute='_compute_amounts', store=True, string='Total')

    @api.depends('product_id')
    def _compute_uom_id(self):
        for line in self:
            if not line.uom_id or not line.uom_id._has_common_reference(line.product_id.uom_id):
                line.uom_id = line.product_id.uom_id

    @api.onchange('product_id', 'uom_id')
    def _onchange_product(self):
        if self.product_id and not self.invoice_line_id:
            self.update(self._default_price(self.product_id, self.uom_id, self.quantity, self.return_id))

    @api.model
    def _default_price(self, product, uom, qty, document):
        return self.env['supply.order.line']._default_price(product, uom, qty, document.partner_id, document.kind)

    @api.depends('quantity', 'price_unit', 'discount', 'tax_ids', 'return_id.currency_id')
    def _compute_amounts(self):
        for line in self:
            res = line.tax_ids.compute_all(
                line.price_unit * (1 - (line.discount or 0.0) / 100.0), line.currency_id, line.quantity,
                product=line.product_id, partner=line.return_id.partner_id)
            line.price_subtotal, line.price_total = res['total_excluded'], res['total_included']

    @api.model_create_multi
    def create(self, vals_list):
        lines = super().create(vals_list)
        lines.return_id._check_draft()
        return lines

    def write(self, vals):
        if {'product_id', 'quantity', 'qty_damaged', 'uom_id', 'price_unit', 'discount', 'tax_ids', 'lot_name',
                'invoice_line_id', 'return_id'} & set(vals):
            self.return_id._check_draft()
        return super().write(vals)

    def unlink(self):
        self.return_id._check_draft()
        return super().unlink()

    # ---- helpers of the validation ----------------------------------------------------------------------
    def _lot(self):
        """The lot written on the line, when it exists."""
        self.ensure_one()
        name = (self.lot_name or '').strip()
        if not name or self.product_id.tracking in (False, 'none'):
            return self.env['stock.lot']
        return self.env['stock.lot'].search([
            ('name', '=', name), ('product_id', '=', self.product_id.id),
            ('company_id', 'in', (False, self.company_id.id))], limit=1)

    def _order_links(self, origin):
        """The order lines the goods belong to, so that the order counts them as returned."""
        source = self.invoice_line_id
        product = self.product_id
        sale = origin.sale_line_id or source.sale_line_ids.filtered(lambda l: l.product_id == product)[:1]
        purchase = origin.purchase_line_id or source.purchase_line_id
        return {'sale_line_id': sale.id, 'purchase_line_id': purchase.id,
                'supply_line_id': (origin.supply_line_id or source.supply_line_id).id}

    def _split_on_moves(self, taken):
        """[(original move or empty, quantity in that move's unit, or in the line's)]: which deliveries or
        receipts the goods came with, the latest first. ``taken``: {move id: quantity given to other lines}."""
        self.ensure_one()
        source, left, parts = self.invoice_line_id, self.quantity, []
        moves = source.supply_line_id.move_ids | source.sale_line_ids.move_ids | source.purchase_line_id.move_ids
        sale = self.return_id.kind == 'sale'
        moves = moves.filtered(lambda m: m.state == 'done' and m.product_id == self.product_id and (
            m.location_dest_id.usage == 'customer' if sale else m.location_id.usage == 'supplier'))
        for move in moves.sorted(lambda m: (m.date, m.id), reverse=True):
            back = sum(r.uom_id._compute_quantity(r.quantity, move.uom_id, round=False)
                       for r in move.returned_move_ids if r.state == 'done')
            free = move.uom_id._compute_quantity(move.quantity - back - taken[move.id], self.uom_id, round=False)
            qty = min(free, left)
            if not _positive(qty):
                continue
            in_move = to_whole_units(self.uom_id, qty, move.uom_id)
            taken[move.id] += in_move
            parts.append((move, in_move))
            left -= qty
        if _positive(left):
            parts.append((self.env['stock.move'], left))
        return parts

    def _set_lots(self, move):
        """The lots of a tracked item: the one written on the line, else those it was delivered or received with."""
        self.ensure_one()
        product, origin = move.product_id, move.origin_returned_move_id
        needed = move.uom_id._compute_quantity(move.product_uom_qty, product.uom_id, round=False)
        lot = self._lot()
        if self.lot_name and not lot:
            if self.return_id.kind == 'purchase':
                raise UserError(_("%(item)s: there is no lot %(lot)s in stock.", item=product.display_name, lot=self.lot_name))
            lot = self.env['stock.lot'].create({
                'name': self.lot_name.strip(), 'product_id': product.id, 'company_id': self.company_id.id})
        if lot and self.return_id.kind == 'purchase':
            move.move_line_ids.unlink()
            return self.return_id._take_lot(move, lot, needed)
        if lot:
            picks = [(lot, needed)]
        elif self.return_id.kind == 'purchase':
            if float_compare(move.quantity, move.product_uom_qty, precision_digits=DIGITS) < 0:
                raise UserError(_("%s: write the number of the lot that goes back.", product.display_name))
            return
        else:
            free = defaultdict(float)
            for ml in origin.move_line_ids:
                free[ml.lot_id] += ml.quantity_product_uom
            for ml in origin.returned_move_ids.filtered(lambda m: m.state == 'done').move_line_ids:
                free[ml.lot_id] -= ml.quantity_product_uom
            picks = []
            for found, qty in free.items():
                qty = min(qty, needed - sum(q for _lot, q in picks))
                if found and _positive(qty):
                    picks.append((found, qty))
        if not float_is_zero(needed - sum(q for _lot, q in picks), precision_digits=DIGITS):
            raise UserError(_("%s: write its lot number.", product.display_name))
        move.move_line_ids.unlink()
        for found, qty in picks:
            self.env['stock.move.line'].create(dict(
                move._prepare_move_line_vals(), quantity=qty, uom_id=product.uom_id.id, lot_id=found.id))

    def _credit_vals(self):
        self.ensure_one()
        source, sale = self.invoice_line_id, self.return_id.kind == 'sale'
        vals = {
            'product_id': self.product_id.id, 'quantity': self.quantity, 'product_uom_id': self.uom_id.id,
            'price_unit': self.price_unit, 'discount': self.discount, 'tax_ids': [Command.set(self.tax_ids.ids)],
            'supply_return_line_id': self.id,
        }
        if source:
            vals.update(account_id=source.account_id.id, supply_line_id=source.supply_line_id.id,
                        analytic_distribution=source.analytic_distribution)
            if sale:
                vals['sale_line_ids'] = [Command.set(source.sale_line_ids.ids)]
            else:
                vals['purchase_line_id'] = source.purchase_line_id.id
        return vals

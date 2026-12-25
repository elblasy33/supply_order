from odoo import Command, _, api, fields, models
from odoo.exceptions import UserError

# Who may see (and set) prices; the level below works with quantities only.
PRICE_GROUP = 'advance_logistics_billing.group_advance_receipt_user'


class AdvanceReceipt(models.Model):
    """Pre-Receipt: purchase order + incoming transfer + vendor bill (+ payment)."""
    _name = 'advance.receipt'
    _description = 'Pre-Receipt'
    _inherit = ['advance.logistics.mixin']
    _alb_link_field = 'advance_receipt_id'
    _alb_prefix = 'receipt'
    _alb_price_group = PRICE_GROUP

    currency_id = fields.Many2one(
        'res.currency', string='Currency', required=True, compute='_compute_currency_id',
        store=True, readonly=False, precompute=True)
    line_ids = fields.One2many('advance.receipt.line', 'receipt_id', string='Lines', copy=True)
    purchase_order_id = fields.Many2one('purchase.order', string='Purchase Order', copy=False, readonly=True, groups=PRICE_GROUP)
    picking_ids = fields.One2many('stock.picking', 'advance_receipt_id', string='Transfers')
    invoice_ids = fields.One2many('account.move', 'advance_receipt_id', string='Invoices', groups=PRICE_GROUP)
    payment_ids = fields.One2many('account.payment', 'advance_receipt_id', string='Payments', groups=PRICE_GROUP)
    picking_count = fields.Integer(compute='_compute_counts', compute_sudo=True)
    invoice_count = fields.Integer(compute='_compute_counts', compute_sudo=True)
    payment_count = fields.Integer(compute='_compute_counts', compute_sudo=True)
    payment_state = fields.Selection(
        [('not_paid', 'Not Paid'), ('partial', 'Partially Paid'), ('paid', 'Paid')],
        compute='_compute_payment_state', store=True)
    amount_untaxed = fields.Monetary(
        compute='_compute_amounts', store=True, currency_field='currency_id', groups=PRICE_GROUP)
    amount_total = fields.Monetary(
        compute='_compute_amounts', store=True, currency_field='currency_id', groups=PRICE_GROUP)

    payment_amount = fields.Monetary(groups=PRICE_GROUP)

    @api.depends('partner_id', 'company_id')
    def _compute_currency_id(self):
        for rec in self:
            rec.currency_id = (
                rec.partner_id.with_company(rec.company_id).property_purchase_currency_id
                or rec.company_id.currency_id)

    @api.depends('line_ids.price_subtotal', 'line_ids.price_total')
    def _compute_amounts(self):
        for rec in self:
            rec.amount_untaxed = sum(rec.line_ids.mapped('price_subtotal'))
            rec.amount_total = sum(rec.line_ids.mapped('price_total'))

    @api.depends('picking_ids', 'invoice_ids', 'payment_ids')
    def _compute_counts(self):
        for rec in self:
            rec.picking_count = len(rec.picking_ids)
            rec.invoice_count = len(rec.invoice_ids)
            rec.payment_count = len(rec.payment_ids)

    @api.depends('invoice_ids.payment_state', 'invoice_ids.state')
    def _compute_payment_state(self):
        for rec in self:
            states = rec.invoice_ids.filtered(lambda m: m.state == 'posted').mapped('payment_state')
            if states and all(s in ('paid', 'in_payment') for s in states):
                rec.payment_state = 'paid'
            elif any(s in ('paid', 'in_payment', 'partial') for s in states):
                rec.payment_state = 'partial'
            else:
                rec.payment_state = 'not_paid'

    # -- stat buttons ---------------------------------------------------
    def _alb_open(self, name, model, records):
        action = {'type': 'ir.actions.act_window', 'name': name, 'res_model': model,
                  'domain': [('id', 'in', records.ids)], 'view_mode': 'list,form'}
        if len(records) == 1:
            action.update(view_mode='form', res_id=records.id)
        return action

    def action_view_order(self):
        return self._alb_open(_("Purchase Order"), 'purchase.order', self.purchase_order_id)

    def action_view_pickings(self):
        return self._alb_open(_("Transfers"), 'stock.picking', self.picking_ids)

    def action_view_invoices(self):
        return self._alb_open(_("Invoices"), 'account.move', self.invoice_ids)

    def action_view_payments(self):
        return self._alb_open(_("Payments"), 'account.payment', self.payment_ids)

    # -- engine hooks ---------------------------------------------------
    def _alb_lines(self):
        return self.line_ids

    def _alb_create_order(self):
        self.ensure_one()
        order = self.env['purchase.order'].create({
            'partner_id': self.partner_id.id,
            'company_id': self.company_id.id,
            'currency_id': self.currency_id.id,
            'picking_type_id': self.warehouse_id.in_type_id.id,
            'date_order': fields.Datetime.to_datetime(self.date),
            'user_id': self.user_id.id,
            'origin': self.name,
            'note': self.note,
            'order_line': [Command.create({
                'product_id': l.product_id.id,
                'name': l.name,
                'product_qty': l.qty,
                'uom_id': l.uom_id.id,
                'price_unit': l.price_unit,
                'discount': l.discount,
                'tax_ids': [Command.set(l.tax_ids.ids)],
                'date_planned': fields.Datetime.to_datetime(self.date),
            }) for l in self.line_ids],
        })
        self.purchase_order_id = order
        return order

    def _alb_confirm_order(self, order):
        order.button_confirm()
        if order.state == 'to approve':
            order.button_approve()
        if order.state != 'purchase':
            raise UserError(_("Purchase order %s could not be confirmed.", order.name))

    def _alb_get_pickings(self, order):
        return order.picking_ids

    def _alb_prepare_invoice_vals(self, order):
        order = order.with_context(default_move_type='in_invoice')
        vals = order._prepare_invoice()
        vals['invoice_line_ids'] = [
            Command.create(dict(line._prepare_account_move_line(), sequence=seq, quantity=line.product_qty))
            for seq, line in enumerate(order.order_line.filtered(lambda l: not l.display_type), 10)
        ]
        return vals

    def _alb_cancel_order(self):
        self.purchase_order_id.button_cancel()


class AdvanceReceiptLine(models.Model):
    _name = 'advance.receipt.line'
    _description = 'Pre-Receipt Line'
    _order = 'receipt_id, sequence, id'

    receipt_id = fields.Many2one('advance.receipt', required=True, ondelete='cascade', index=True)
    sequence = fields.Integer(default=10)
    company_id = fields.Many2one(related='receipt_id.company_id', store=True)
    currency_id = fields.Many2one(related='receipt_id.currency_id')
    product_id = fields.Many2one(
        'product.product', string='Product', required=True,
        domain="[('purchase_ok', '=', True), ('type', '!=', 'combo')]")
    name = fields.Text(string='Description', compute='_compute_product_values', store=True, readonly=False, precompute=True)
    qty = fields.Float(string='Quantity', digits='Product Unit', default=1.0, required=True)
    uom_id = fields.Many2one('uom.uom', string='Unit', compute='_compute_product_values',
                             store=True, readonly=False, required=True, precompute=True,
                             domain="[('id', 'in', allowed_uom_ids)]")
    allowed_uom_ids = fields.Many2many('uom.uom', compute='_compute_allowed_uom_ids')
    price_unit = fields.Float(string='Unit Price', digits='Product Price', groups=PRICE_GROUP,
                              compute='_compute_price_unit', store=True, readonly=False, precompute=True)
    discount = fields.Float(string='Discount (%)', digits='Discount', groups=PRICE_GROUP,
                            compute='_compute_discount', store=True, readonly=False, precompute=True)
    tax_ids = fields.Many2many(
        'account.tax', 'advance_receipt_line_tax_rel', 'line_id', 'tax_id', string='Taxes',
        compute='_compute_product_values', store=True, readonly=False,
        domain="[('type_tax_use', '=', 'purchase')]", check_company=True, precompute=True)
    price_subtotal = fields.Monetary(compute='_compute_totals', store=True, groups=PRICE_GROUP)
    price_total = fields.Monetary(compute='_compute_totals', store=True, groups=PRICE_GROUP)

    def _alb_purchase_line(self, with_qty=False):
        """Throw-away (in-memory) purchase line: Odoo's own logic gives description, UoM,
        taxes, vendor price (``supplierinfo`` by quantity / UoM / date) and discount."""
        doc = self.receipt_id
        order = self.env['purchase.order'].new({
            'partner_id': doc.partner_id.id,
            'company_id': doc.company_id.id,
            'currency_id': doc.currency_id.id,
            'date_order': fields.Datetime.to_datetime(doc.date),
        })
        vals = {'order_id': order.id, 'product_id': self.product_id.id}
        if with_qty:
            vals.update(product_qty=self.qty or 1.0, uom_id=self.uom_id.id)
        return self.env['purchase.order.line'].new(vals)

    @api.depends('product_id', 'product_id.uom_id', 'product_id.uom_ids', 'product_id.extra_uom_ids', 'product_id.seller_ids.uom_id')
    def _compute_allowed_uom_ids(self):
        """The units set on the product and those of its vendors, as on a purchase order: not every unit of the system."""
        for line in self:
            sellers = line.product_id.sudo().seller_ids.filtered(lambda s: s.product_id.id in (False, line.product_id.id))
            line.allowed_uom_ids = line.product_id._get_available_uoms() | sellers.uom_id

    @api.depends('product_id')
    def _compute_product_values(self):
        for line in self:
            if not line.product_id:
                continue
            purchase_line = line._alb_purchase_line()
            line.name = purchase_line.name or line.product_id.display_name
            line.uom_id = purchase_line.uom_id or line.product_id.uom_id
            line.tax_ids = purchase_line.tax_ids

    @api.depends('product_id', 'qty', 'uom_id', 'receipt_id.currency_id', 'receipt_id.date',
                 'receipt_id.partner_id')
    def _compute_price_unit(self):
        for line in self:
            if line.product_id:
                line.price_unit = line._alb_purchase_line(with_qty=True).price_unit

    @api.depends('product_id', 'qty', 'uom_id', 'receipt_id.currency_id', 'receipt_id.date',
                 'receipt_id.partner_id')
    def _compute_discount(self):
        for line in self:
            if line.product_id:
                line.discount = line._alb_purchase_line(with_qty=True).discount

    @api.depends('qty', 'price_unit', 'discount', 'tax_ids', 'product_id')
    def _compute_totals(self):
        for line in self:
            price = line.price_unit * (1 - (line.discount or 0.0) / 100.0)
            res = line.tax_ids.compute_all(
                price, line.currency_id, line.qty, product=line.product_id, partner=line.receipt_id.partner_id)
            line.price_subtotal = res['total_excluded']
            line.price_total = res['total_included']

    @api.model_create_multi
    def create(self, vals_list):
        self._alb_check_parent_draft(self.env['advance.receipt'].browse(
            [v['receipt_id'] for v in vals_list if v.get('receipt_id')]))
        return super().create(vals_list)

    def write(self, vals):
        self._alb_check_parent_draft(self.receipt_id)
        agreed = []
        if 'qty' in vals and not {'product_id', 'uom_id'} & set(vals) and not self.has_field_access(
                self._fields['price_unit'], 'write'):
            # the new quantity recomputes the price: a user who cannot see it must not change what was agreed
            agreed = [(line, line.price_unit, line.discount) for line in self.sudo()]
        res = super().write(vals)
        for line, price_unit, discount in agreed:
            line.write({'price_unit': price_unit, 'discount': discount})
        return res

    def unlink(self):
        self._alb_check_parent_draft(self.receipt_id)
        return super().unlink()

    @api.model
    def _alb_check_parent_draft(self, parents):
        if not self.env.context.get('alb_engine') and any(p.state != 'draft' for p in parents):
            raise UserError(_("Lines can only be changed while the document is in draft."))

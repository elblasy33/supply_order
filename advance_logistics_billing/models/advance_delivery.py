from collections import defaultdict

from odoo import Command, _, api, fields, models
from odoo.exceptions import UserError

# Who may see (and set) prices; the level below works with quantities only.
PRICE_GROUP = 'advance_logistics_billing.group_advance_delivery_user'


class AdvanceDelivery(models.Model):
    """Pre-Delivery: sale order + outgoing transfer + customer invoice (+ payment)."""
    _name = 'advance.delivery'
    _description = 'Pre-Delivery'
    _inherit = ['advance.logistics.mixin']
    _alb_link_field = 'advance_delivery_id'
    _alb_prefix = 'delivery'
    _alb_price_group = PRICE_GROUP

    pricelist_id = fields.Many2one(
        'product.pricelist', string='Pricelist', compute='_compute_pricelist_id', store=True,
        readonly=False, precompute=True, check_company=True, tracking=True)
    currency_id = fields.Many2one(
        'res.currency', string='Currency', compute='_compute_currency_id', store=True, precompute=True)
    apply_promotions = fields.Boolean(
        string='Apply Promotions', default=True,
        help="Apply the automatic promotion / loyalty programs on the generated sales order.")
    coupon_codes = fields.Char(
        string='Promo / Gift Card Codes', help="Comma-separated promo codes or gift card / coupon codes.")
    promotions_available = fields.Boolean(compute='_compute_promotions_available')
    promo_amount = fields.Monetary(
        string='Promotions Amount', currency_field='currency_id', copy=False, readonly=True, groups=PRICE_GROUP,
        help="Difference between the sales order total and this document total, due to promotions.")
    line_ids = fields.One2many('advance.delivery.line', 'delivery_id', string='Lines', copy=True)
    sale_order_id = fields.Many2one('sale.order', string='Sales Order', copy=False, readonly=True, groups=PRICE_GROUP)
    picking_ids = fields.One2many('stock.picking', 'advance_delivery_id', string='Transfers')
    invoice_ids = fields.One2many('account.move', 'advance_delivery_id', string='Invoices', groups=PRICE_GROUP)
    payment_ids = fields.One2many('account.payment', 'advance_delivery_id', string='Payments', groups=PRICE_GROUP)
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
    def _compute_pricelist_id(self):
        for rec in self:
            rec.pricelist_id = rec.partner_id.with_company(rec.company_id).property_product_pricelist

    @api.depends('pricelist_id', 'company_id')
    def _compute_currency_id(self):
        for rec in self:
            rec.currency_id = rec.pricelist_id.currency_id or rec.company_id.currency_id

    def _compute_promotions_available(self):
        available = 'loyalty.program' in self.env
        for rec in self:
            rec.promotions_available = available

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
        return self._alb_open(_("Sales Order"), 'sale.order', self.sale_order_id)

    def action_view_pickings(self):
        return self._alb_open(_("Transfers"), 'stock.picking', self.picking_ids)

    def action_view_invoices(self):
        return self._alb_open(_("Invoices"), 'account.move', self.invoice_ids)

    def action_view_payments(self):
        return self._alb_open(_("Payments"), 'account.payment', self.payment_ids)

    # -- engine hooks ---------------------------------------------------
    def _alb_lines(self):
        return self.line_ids

    def _alb_stock_needs(self, order):
        """Return ``{product: qty}`` (in product UoM) of storable goods the order will move.

        Kits (phantom BoM, when ``mrp`` is installed) are exploded into their components.
        """
        needs = defaultdict(float)
        lines = order.order_line.filtered(
            lambda l: not l.display_type and l.product_id and l.product_id.type == 'consu')
        boms = {}
        if 'mrp.bom' in self.env and lines:
            boms = self.env['mrp.bom']._bom_find(
                lines.product_id, company_id=order.company_id.id, bom_type='phantom')
        for line in lines:
            product = line.product_id
            qty = line.product_uom_id._compute_quantity(line.product_uom_qty, product.uom_id)
            bom = boms.get(product)
            if bom:
                _boms, components = bom.explode(product, qty)
                for bom_line, data in components:
                    comp = bom_line.product_id
                    if comp.is_storable:
                        needs[comp] += bom_line.uom_id._compute_quantity(data['qty'], comp.uom_id)
            elif product.is_storable:
                needs[product] += qty
        return needs

    def _alb_check_stock(self, order):
        """Block validation when storable products (or kit components) are not available."""
        self.ensure_one()
        if self._alb_setting('stock_policy') != 'block':
            return
        short = []
        for product, qty in self._alb_stock_needs(order).items():
            free = product.with_context(warehouse_id=self.warehouse_id.id).free_qty
            if free < qty:
                short.append("%s (%s / %s)" % (product.display_name, free, qty))
        if short:
            raise UserError(_(
                "Insufficient stock in %(wh)s for:\n%(lines)s",
                wh=self.warehouse_id.display_name, lines="\n".join(short)))

    def _alb_apply_promotions(self, order):
        """Apply automatic promotions and the typed codes (promo codes, gift cards, coupons).

        Needs ``sale_loyalty``.  A code that cannot be applied, or that offers several
        rewards to choose from, aborts the validation with an explicit message (the
        whole chain is rolled back) rather than silently producing a different total.
        """
        self.ensure_one()
        codes = [c.strip() for c in (self.coupon_codes or '').split(',') if c.strip()]
        if 'loyalty.program' not in self.env:
            if codes:
                raise UserError(_("Install Sales Loyalty (sale_loyalty) to use promo / gift card codes."))
            return
        if not self.apply_promotions and not codes:
            return
        for code in codes:
            result = order._try_apply_code(code)
            if 'error' in result:
                raise UserError(_("Code %(code)s: %(error)s", code=code, error=result['error']))
            self._alb_claim_rewards(order, result, code)
        if self.apply_promotions:
            order._update_programs_and_rewards()
            self._alb_claim_rewards(order, order._get_claimable_rewards())
            order._update_programs_and_rewards()
        order.invalidate_recordset(['amount_total'])
        self.promo_amount = order.amount_total - self.amount_total

    def _alb_claim_rewards(self, order, claimable, code=None):
        """Apply the claimable rewards that need no choice (exactly one reward per coupon)."""
        for coupon, rewards in claimable.items():
            if len(rewards) == 1:
                order._apply_program_reward(rewards, coupon)
            elif code:
                raise UserError(_(
                    "Code %s offers several rewards; apply it manually on the sales order.", code))

    def _alb_create_order(self):
        self.ensure_one()
        order = self.env['sale.order'].create({
            'partner_id': self.partner_id.id,
            'company_id': self.company_id.id,
            'warehouse_id': self.warehouse_id.id,
            'pricelist_id': self.pricelist_id.id,
            'date_order': fields.Datetime.to_datetime(self.date),
            'user_id': self.user_id.id,
            'origin': self.name,
            'note': self.note,
            'order_line': [Command.create({
                'product_id': l.product_id.id,
                'name': l.name,
                'product_uom_qty': l.qty,
                'product_uom_id': l.uom_id.id,
                'price_unit': l.price_unit,
                'discount': l.discount,
                'tax_ids': [Command.set(l.tax_ids.ids)],
            }) for l in self.line_ids],
        })
        self.sale_order_id = order
        return order

    def _alb_confirm_order(self, order):
        order.action_confirm()
        if order.state != 'sale':
            raise UserError(_("Sales order %s could not be confirmed.", order.name))

    def _alb_get_pickings(self, order):
        return order.picking_ids

    def _alb_prepare_invoice_vals(self, order):
        vals = order._prepare_invoice()
        vals['invoice_line_ids'] = [
            Command.create(line._prepare_invoice_line(sequence=seq, quantity=line.product_uom_qty))
            for seq, line in enumerate(order.order_line.filtered(lambda l: not l.display_type), 10)
        ]
        return vals

    def _alb_cancel_order(self):
        self.sale_order_id.with_context(disable_cancel_warning=True)._action_cancel()


class AdvanceDeliveryLine(models.Model):
    _name = 'advance.delivery.line'
    _description = 'Pre-Delivery Line'
    _order = 'delivery_id, sequence, id'

    delivery_id = fields.Many2one('advance.delivery', required=True, ondelete='cascade', index=True)
    sequence = fields.Integer(default=10)
    company_id = fields.Many2one(related='delivery_id.company_id', store=True)
    currency_id = fields.Many2one(related='delivery_id.currency_id')
    product_id = fields.Many2one(
        'product.product', string='Product', required=True,
        domain="[('sale_ok', '=', True), ('type', '!=', 'combo')]")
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
        'account.tax', 'advance_delivery_line_tax_rel', 'line_id', 'tax_id', string='Taxes',
        compute='_compute_product_values', store=True, readonly=False,
        domain="[('type_tax_use', '=', 'sale')]", check_company=True, precompute=True)
    price_subtotal = fields.Monetary(compute='_compute_totals', store=True, groups=PRICE_GROUP)
    price_total = fields.Monetary(compute='_compute_totals', store=True, groups=PRICE_GROUP)

    def _alb_sale_line(self, with_qty=False):
        """Throw-away (in-memory) sale line: Odoo's own logic gives description, UoM, taxes
        (with fiscal position), pricelist price and discount."""
        doc = self.delivery_id
        order = self.env['sale.order'].new({
            'partner_id': doc.partner_id.id,
            'company_id': doc.company_id.id,
            'pricelist_id': doc.pricelist_id.id,
            'date_order': fields.Datetime.to_datetime(doc.date),
        })
        vals = {'order_id': order.id, 'product_id': self.product_id.id}
        if with_qty:
            vals.update(product_uom_qty=self.qty or 1.0, product_uom_id=self.uom_id.id)
        return self.env['sale.order.line'].new(vals)

    @api.depends('product_id', 'product_id.uom_id', 'product_id.uom_ids', 'product_id.extra_uom_ids')
    def _compute_allowed_uom_ids(self):
        """The units set on the product, as on a sales order: not every unit of the system."""
        for line in self:
            line.allowed_uom_ids = line.product_id._get_available_uoms()

    @api.depends('product_id')
    def _compute_product_values(self):
        for line in self:
            if not line.product_id:
                continue
            sale_line = line._alb_sale_line()
            line.name = sale_line.name
            line.uom_id = sale_line.product_uom_id or line.product_id.uom_id
            line.tax_ids = sale_line.tax_ids

    @api.depends('product_id', 'qty', 'uom_id', 'delivery_id.pricelist_id', 'delivery_id.date',
                 'delivery_id.partner_id')
    def _compute_price_unit(self):
        for line in self:
            if line.product_id:
                line.price_unit = line._alb_sale_line(with_qty=True).price_unit

    @api.depends('product_id', 'qty', 'uom_id', 'delivery_id.pricelist_id', 'delivery_id.date',
                 'delivery_id.partner_id')
    def _compute_discount(self):
        for line in self:
            if line.product_id:
                line.discount = line._alb_sale_line(with_qty=True).discount

    @api.depends('qty', 'price_unit', 'discount', 'tax_ids', 'product_id')
    def _compute_totals(self):
        for line in self:
            price = line.price_unit * (1 - (line.discount or 0.0) / 100.0)
            res = line.tax_ids.compute_all(
                price, line.currency_id, line.qty, product=line.product_id, partner=line.delivery_id.partner_id)
            line.price_subtotal = res['total_excluded']
            line.price_total = res['total_included']

    @api.model_create_multi
    def create(self, vals_list):
        self._alb_check_parent_draft(self.env['advance.delivery'].browse(
            [v['delivery_id'] for v in vals_list if v.get('delivery_id')]))
        return super().create(vals_list)

    def write(self, vals):
        self._alb_check_parent_draft(self.delivery_id)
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
        self._alb_check_parent_draft(self.delivery_id)
        return super().unlink()

    @api.model
    def _alb_check_parent_draft(self, parents):
        if not self.env.context.get('alb_engine') and any(p.state != 'draft' for p in parents):
            raise UserError(_("Lines can only be changed while the document is in draft."))

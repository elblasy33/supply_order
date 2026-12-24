from odoo import _, api, fields, models
from odoo.exceptions import ValidationError


class SupplyVan(models.Model):
    """A salesman's van: the warehouse he sells from and the cash box he collects into are his alone,
    so what he holds at any moment is simply their balance."""
    _name = 'supply.van'
    _description = 'Sales van'
    _order = 'name'

    name = fields.Char(required=True)
    active = fields.Boolean(default=True)
    company_id = fields.Many2one('res.company', required=True, default=lambda self: self.env.company)
    ext_user_id = fields.Many2one('external.user', string='Salesman (App)', index=True)
    warehouse_id = fields.Many2one('stock.warehouse', required=True, string='Van stock')
    journal_id = fields.Many2one('account.journal', required=True, string='Van cash box', domain=[('type', '=', 'cash')])
    stop_ids = fields.One2many('supply.van.stop', 'van_id', string='Route')

    @api.constrains('active', 'ext_user_id', 'warehouse_id', 'journal_id')
    def _check_not_shared(self):
        for van in self.filtered('active'):
            others = self.search([('id', '!=', van.id), ('company_id', '=', van.company_id.id)])
            if van.ext_user_id and van.ext_user_id in others.ext_user_id:
                raise ValidationError(_("%s already has another van.", van.ext_user_id.name))
            if van.warehouse_id in others.warehouse_id:
                raise ValidationError(_("The warehouse %s already belongs to another van.", van.warehouse_id.name))
            if van.journal_id in others.journal_id:
                raise ValidationError(_("The cash box %s already belongs to another van.", van.journal_id.name))


class SupplyVanStop(models.Model):
    _name = 'supply.van.stop'
    _description = 'Customer on a van route'
    _order = 'sequence, id'

    van_id = fields.Many2one('supply.van', required=True, ondelete='cascade', index=True)
    sequence = fields.Integer(default=10)
    partner_id = fields.Many2one('res.partner', required=True, string='Customer')
    days = fields.Char(help="Days of the visit as digits, 0 = Monday … 6 = Sunday; for example 25 = Wednesday and "
                            "Saturday. Empty = every day.")

    _partner_unique = models.Constraint('unique(van_id, partner_id)', 'This customer is already on the route.')

    @api.constrains('days')
    def _check_days(self):
        for stop in self:
            if set(stop.days or '') - set('0123456'):
                raise ValidationError(_("The days of a visit are digits from 0 (Monday) to 6 (Sunday)."))


class SupplyVanVisit(models.Model):
    """One thing done at a customer: a sale, a collection, or a visit without an order. ``client_key`` is made on
    the salesman's phone: sending the same operation again, even weeks later, finds this record and does nothing."""
    _name = 'supply.van.visit'
    _description = 'Van visit'
    _order = 'date desc, id desc'

    van_id = fields.Many2one('supply.van', required=True, index=True, readonly=True)
    company_id = fields.Many2one(related='van_id.company_id', store=True)
    ext_user_id = fields.Many2one('external.user', string='Salesman (App)', readonly=True)
    partner_id = fields.Many2one('res.partner', required=True, string='Customer', index=True, readonly=True)
    date = fields.Datetime(required=True, readonly=True)
    day = fields.Date(required=True, index=True, readonly=True)
    result = fields.Selection([
        ('sale', 'Sale'), ('collect', 'Collection'), ('no_need', 'Did not need anything'), ('closed', 'Closed'),
        ('later', 'Asked to come later'), ('other', 'Other')], required=True, readonly=True)
    note = fields.Char(readonly=True)
    sale_id = fields.Many2one('sale.order', readonly=True)
    invoice_id = fields.Many2one('account.move', readonly=True)
    payment_id = fields.Many2one('account.payment', readonly=True)
    amount_sale = fields.Float(readonly=True)
    amount_paid = fields.Float(readonly=True)
    notice = fields.Char(readonly=True, help="What the office still has to finish.")
    client_key = fields.Char(readonly=True, index=True)

    _client_key_unique = models.Constraint('unique(client_key)', 'This operation was already recorded.')


class SupplyVanClose(models.Model):
    """End of the day: what the salesman counted next to what Odoo expected. Accepting it moves the counted cash to a
    treasury; a shortage stays in the van's cash box (it is still his to hand over)."""
    _name = 'supply.van.close'
    _description = 'Van closing'
    _order = 'date desc, id desc'

    van_id = fields.Many2one('supply.van', required=True, index=True, readonly=True)
    company_id = fields.Many2one(related='van_id.company_id', store=True)
    ext_user_id = fields.Many2one('external.user', string='Salesman (App)', readonly=True)
    date = fields.Datetime(required=True, readonly=True, default=fields.Datetime.now)
    state = fields.Selection([('submitted', 'Waiting'), ('accepted', 'Accepted')], default='submitted', required=True,
                             readonly=True)
    expected_cash = fields.Float(readonly=True)
    counted_cash = fields.Float(readonly=True)
    cash_difference = fields.Float(compute='_compute_cash_difference', store=True)
    sale_count = fields.Integer(readonly=True)
    sale_total = fields.Float(readonly=True)
    collected_total = fields.Float(readonly=True)
    visit_count = fields.Integer(readonly=True)
    note = fields.Text(readonly=True)
    line_ids = fields.One2many('supply.van.close.line', 'close_id', string='Counted items', readonly=True)
    payment_id = fields.Many2one('account.payment', string='Cash handed over', readonly=True)
    accepted_ext_user_id = fields.Many2one('external.user', string='Accepted by (App)', readonly=True)

    @api.depends('expected_cash', 'counted_cash')
    def _compute_cash_difference(self):
        for close in self:
            close.cash_difference = close.counted_cash - close.expected_cash

    @api.depends('van_id', 'date')
    def _compute_display_name(self):
        for close in self:
            close.display_name = '%s %s' % (close.van_id.name or '', close.date or '')


class SupplyVanCloseLine(models.Model):
    _name = 'supply.van.close.line'
    _description = 'Item counted at a van closing'

    close_id = fields.Many2one('supply.van.close', required=True, ondelete='cascade', index=True)
    product_id = fields.Many2one('product.product', required=True)
    expected = fields.Float(digits='Product Unit')
    counted = fields.Float(digits='Product Unit')
    difference = fields.Float(compute='_compute_difference', store=True, digits='Product Unit')

    @api.depends('expected', 'counted')
    def _compute_difference(self):
        for line in self:
            line.difference = line.counted - line.expected

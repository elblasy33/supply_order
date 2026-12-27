from odoo import _, api, fields, models
from odoo.exceptions import UserError, ValidationError
from odoo.tools import SQL

TREASURY = "[('type', 'in', ('cash', 'bank')), ('default_account_id', '!=', False), ('company_id', '=', company_id)]"
# what a confirmed transfer says never changes; the rest of the fields are only ever written by this model
CONTENT = {'source_id', 'target_id', 'amount', 'date', 'memo', 'company_id'}
OUTCOME = {'state', 'name', 'out_payment_id', 'in_payment_id', 'confirmed_by', 'confirmed_on', 'balances_known',
           'source_before', 'target_before'}


class TreasuryTransfer(models.Model):
    _name = 'treasury.transfer'
    _description = 'Treasury Transfer'
    _inherit = ['mail.thread']
    _order = 'date desc, id desc'
    _check_company_auto = True

    name = fields.Char(string='Number', readonly=True, copy=False, index='trigram')
    state = fields.Selection(
        [('draft', 'Draft'), ('posted', 'Confirmed'), ('cancelled', 'Cancelled')],
        string='Status', default='draft', required=True, readonly=True, copy=False, tracking=True, index=True)
    company_id = fields.Many2one('res.company', required=True, readonly=True, default=lambda self: self.env.company)
    currency_id = fields.Many2one(related='company_id.currency_id')
    date = fields.Date(required=True, default=fields.Date.context_today, copy=False)
    source_id = fields.Many2one(
        'account.journal', string='From Treasury', required=True, check_company=True, domain=TREASURY, ondelete='restrict')
    target_id = fields.Many2one(
        'account.journal', string='To Treasury', required=True, check_company=True, domain=TREASURY, ondelete='restrict')
    amount = fields.Monetary(required=True, tracking=True)
    memo = fields.Char(string='Reason')
    out_payment_id = fields.Many2one('account.payment', string='Money Out', readonly=True, copy=False, index='btree_not_null')
    in_payment_id = fields.Many2one('account.payment', string='Money In', readonly=True, copy=False, index='btree_not_null')
    confirmed_by = fields.Char(readonly=True, copy=False)
    confirmed_on = fields.Datetime(readonly=True, copy=False)

    # balances as they were when the transfer was confirmed
    balances_known = fields.Boolean(readonly=True, copy=False)
    source_before = fields.Monetary(readonly=True, copy=False)
    target_before = fields.Monetary(readonly=True, copy=False)
    # what the screen shows: today's balances on a draft, those of the confirmation afterwards
    source_balance = fields.Monetary(string='Balance Before (From)', compute='_compute_balances')
    source_after = fields.Monetary(string='Balance After (From)', compute='_compute_balances')
    target_balance = fields.Monetary(string='Balance Before (To)', compute='_compute_balances')
    target_after = fields.Monetary(string='Balance After (To)', compute='_compute_balances')
    shortage = fields.Selection([('cash', 'Not enough cash'), ('bank', 'Bank overdrawn')], compute='_compute_balances')

    @api.depends('source_id', 'target_id', 'amount', 'state', 'source_before', 'target_before')
    def _compute_balances(self):
        api_ = self.env['supply.api']
        for rec in self:
            draft = rec.state == 'draft'
            source = api_._cash_balance(rec.source_id) if draft else rec.source_before
            target = api_._cash_balance(rec.target_id) if draft else rec.target_before
            rec.source_balance, rec.source_after = source, source - rec.amount
            rec.target_balance, rec.target_after = target, target + rec.amount
            short = draft and rec.source_id and rec.amount and rec.currency_id.compare_amounts(rec.amount, source) > 0
            rec.shortage = rec.source_id.type if short else False

    @api.depends('name', 'state')
    def _compute_display_name(self):
        for rec in self:
            rec.display_name = rec.name or _("Draft transfer")

    # ------------------------------------------------------------------
    # rules
    # ------------------------------------------------------------------
    @api.constrains('source_id', 'target_id', 'amount')
    def _check_transfer(self):
        for rec in self:
            if rec.source_id == rec.target_id:
                raise ValidationError(_("Choose two different treasuries."))
            if rec.currency_id.compare_amounts(rec.amount, 0) <= 0:
                raise ValidationError(_("The amount must be greater than zero."))
            for journal in rec.source_id | rec.target_id:
                if journal.type not in ('cash', 'bank') or not journal.default_account_id:
                    raise ValidationError(_("%s is not a cash or bank treasury.", journal.display_name))
                if journal.currency_id and journal.currency_id != rec.currency_id:
                    raise ValidationError(_("Treasuries in a foreign currency are not supported here."))

    @api.model_create_multi
    def create(self, vals_list):
        if not self.env.su:
            vals_list = [{k: v for k, v in vals.items() if k not in OUTCOME} for vals in vals_list]
        return super().create(vals_list)

    def write(self, vals):
        if not self.env.su and OUTCOME & vals.keys():
            raise UserError(_("Use the buttons to confirm or cancel a transfer."))
        if CONTENT & vals.keys() and any(rec.state != 'draft' for rec in self):
            raise UserError(_("A confirmed transfer cannot be changed. Cancel it and make a new one."))
        return super().write(vals)

    @api.ondelete(at_uninstall=False)
    def _unlink_only_drafts(self):
        if any(rec.state != 'draft' for rec in self):
            raise UserError(_("Only a draft transfer can be deleted. Cancel it instead."))

    # ------------------------------------------------------------------
    # actions
    # ------------------------------------------------------------------
    def action_confirm(self):
        """Both payments, posted and matched, or nothing at all."""
        for rec in self:
            rec.check_access('write')
            if rec.state != 'draft':
                raise UserError(_("Only a draft transfer can be confirmed."))
            if not rec.company_id.transfer_account_id:
                raise UserError(_("Set the company's internal transfer account first."))
            # Two people emptying the same treasury at once: touching its row makes the second one start over
            # and see the balance the first one left.
            self.env.cr.execute(SQL("UPDATE account_journal SET write_date = write_date WHERE id = %s", rec.source_id.id))
            api_ = self.env['supply.api']
            source_before, target_before = api_._cash_balance(rec.source_id), api_._cash_balance(rec.target_id)
            counted = self.env.context.get('treasury_cash_counted')
            if rec.source_id.type == 'cash' and not counted and rec.currency_id.compare_amounts(rec.amount, source_before) > 0:
                raise ValidationError(_("%(treasury)s only has %(balance)s.", treasury=rec.source_id.name,
                                        balance=rec.currency_id.format(source_before)))
            name = rec.name or self.env['ir.sequence'].sudo().next_by_code('treasury.transfer', sequence_date=rec.date)
            out = api_._cash_transfer_payments(
                rec.source_id, rec.target_id, rec.amount, rec.date, ' - '.join(filter(None, (name, rec.memo))))
            rec.sudo().write({
                'state': 'posted', 'name': name, 'out_payment_id': out.id,
                'in_payment_id': out.paired_internal_transfer_payment_id.id, 'balances_known': True,
                'source_before': source_before, 'target_before': target_before,
                'confirmed_by': self._person(), 'confirmed_on': fields.Datetime.now()})
        return True

    def action_cancel(self):
        """Cancels the two entries together; for accounting managers."""
        if not self.env.su and not self.env.user.has_group('account.group_account_manager'):
            raise UserError(_("Only an accounting manager can cancel a transfer."))
        for rec in self:
            if rec.state != 'posted':
                raise UserError(_("Only a confirmed transfer can be cancelled."))
            (rec.out_payment_id | rec.in_payment_id).with_context(treasury_transfer_cancel=True).action_cancel()
            rec.sudo().state = 'cancelled'
        return True

    def action_view_entries(self):
        self.ensure_one()
        return (self.out_payment_id | self.in_payment_id).move_id._get_records_action(name=_("Journal Entries"))

    # ------------------------------------------------------------------
    def _person(self):
        """Who is doing it: the person signed in to the app, or the Odoo user."""
        return self.env['supply.api']._actor().name or self.env.user.name

    @api.model
    def _file_payments(self, payments):
        for out in payments:
            inc = out.paired_internal_transfer_payment_id
            if self.sudo().search_count([('out_payment_id', '=', out.id)], limit=1):
                continue
            self.sudo().create({
                'name': self.env['ir.sequence'].sudo().next_by_code('treasury.transfer', sequence_date=out.date),
                'company_id': out.company_id.id, 'source_id': out.journal_id.id, 'target_id': inc.journal_id.id,
                'amount': out.amount, 'date': out.date, 'memo': out.memo, 'out_payment_id': out.id, 'in_payment_id': inc.id,
                'state': 'posted' if out.move_id.state == inc.move_id.state == 'posted' else 'cancelled',
                'confirmed_by': out.create_uid.name, 'confirmed_on': out.create_date})

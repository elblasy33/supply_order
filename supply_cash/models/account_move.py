from odoo import _, api, fields, models
from odoo.exceptions import ValidationError


class AccountPayment(models.Model):
    _inherit = 'account.payment'

    supply_cash_kind = fields.Selection(
        [('receipt', 'Cash receipt'), ('payment', 'Cash payment'), ('transfer', 'Treasury transfer'),
         ('owner', 'Partner current account')],
        string='Cash voucher', copy=False, index='btree_not_null', readonly=True)


class AccountAccount(models.Model):
    _inherit = 'account.account'

    supply_owner_id = fields.Many2one(
        'res.partner', string='Current Account Of', ondelete='restrict', index='btree_not_null', copy=False,
        help="The owner of the company whose current account (or capital) this is. The app can then move money "
             "between the treasuries and this account.")

    @api.constrains('supply_owner_id', 'account_type')
    def _check_supply_owner(self):
        for account in self:
            if account.supply_owner_id and account.account_type not in (
                    'equity', 'liability_current', 'liability_non_current', 'asset_current'):
                raise ValidationError(_("The current account of a partner must be an equity account or a current asset or liability."))


class HrExpense(models.Model):
    _inherit = 'hr.expense'

    supply_app_user_id = fields.Many2one('external.user', string='App User', readonly=True, copy=False, index='btree_not_null')
    supply_source = fields.Selection(
        [('app', 'App'), ('odoo', 'Odoo')], string='Made In', compute='_compute_supply_source', store=True)

    @api.depends('supply_app_user_id')
    def _compute_supply_source(self):
        # what the app recorded before it kept the name of its user is known by the employee it books on
        generic = self.env['ir.config_parameter'].sudo().get_int('supply_cash.expense_employee_id')
        for expense in self:
            app = expense.supply_app_user_id or (generic and expense.employee_id.id == generic)
            expense.supply_source = 'app' if app else 'odoo'

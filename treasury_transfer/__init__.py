from . import models


def _file_past_transfers(env):
    """The transfers the app made before this module: one document each, in the order they were made."""
    payments = env['account.payment'].search([
        ('supply_cash_kind', '=', 'transfer'), ('payment_type', '=', 'outbound'),
        ('paired_internal_transfer_payment_id', '!=', False)], order='date, id')
    env['treasury.transfer']._file_payments(payments)

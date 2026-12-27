from odoo import models


class SupplyApi(models.AbstractModel):
    _inherit = 'supply.api'

    def _cash_transfer_run(self, source, target, amount, date, ref):
        """A transfer made in the app is the same document, under the same rules, as one made in Odoo."""
        vals = {'source_id': source.id, 'target_id': target.id, 'amount': amount, 'memo': ref or False,
                'company_id': source.company_id.id}
        if date:
            vals['date'] = date
        # the app checks its own roles; its technical account needs no accounting right for that. Anybody else does.
        Transfer = self.env['treasury.transfer']
        transfer = (Transfer.sudo() if self._actor() else Transfer).create(vals)
        transfer.action_confirm()
        return transfer.out_payment_id

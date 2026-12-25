import logging

from odoo import _, api, fields, models
from odoo.exceptions import AccessError, UserError

_logger = logging.getLogger(__name__)


class AdvanceLogisticsMixin(models.AbstractModel):
    """Shared state machine and automation engine of Pre-Delivery / Pre-Receipt.

    Concrete models (``advance.delivery`` / ``advance.receipt``) provide the
    direction specific hooks (``_alb_*``): creating the order, preparing the
    invoice, checking stock, etc.  Everything else (ordering of the steps,
    transactional behaviour, linking, cancellation) lives here.
    """
    _name = 'advance.logistics.mixin'
    _description = 'Advance Logistics Mixin'
    _inherit = ['mail.thread', 'mail.activity.mixin']
    _order = 'date desc, id desc'

    # Names of the Many2one fields added on the standard models (set by subclasses).
    _alb_link_field = None
    # 'delivery' / 'receipt': prefix of the per-direction company settings.
    _alb_prefix = None
    # Group that may see prices and amounts; users below it work with quantities only.
    _alb_price_group = None
    # Fields that may still be written once the document is no longer a draft.
    _alb_free_fields = {'note', 'state', 'message_follower_ids', 'activity_ids'}

    name = fields.Char(string='Reference', default='New', copy=False, readonly=True, index=True)
    state = fields.Selection(
        [('draft', 'Draft'), ('validated', 'Validated'), ('cancelled', 'Cancelled')],
        default='draft', copy=False, tracking=True, index=True)
    partner_id = fields.Many2one(
        'res.partner', string='Partner', required=True, tracking=True, check_company=True)
    company_id = fields.Many2one(
        'res.company', required=True, default=lambda self: self.env.company, index=True)
    # Redefined (computed) by the concrete models; declared here for the Monetary fields.
    currency_id = fields.Many2one('res.currency', string='Currency')
    date = fields.Date(string='Date', required=True, default=fields.Date.context_today, tracking=True)
    warehouse_id = fields.Many2one(
        'stock.warehouse', string='Warehouse', required=True, check_company=True,
        default=lambda self: self.env['stock.warehouse'].search(
            [('company_id', '=', self.env.company.id)], limit=1))
    user_id = fields.Many2one('res.users', string='Responsible', default=lambda self: self.env.user)
    payment_mode = fields.Selection(
        [('deferred', 'Deferred (leave invoice unpaid)'), ('immediate', 'Immediate (pay now)')],
        string='Payment', default='deferred', required=True, tracking=True)
    payment_journal_id = fields.Many2one(
        'account.journal', string='Payment Journal', check_company=True,
        domain="[('type', 'in', ('bank', 'cash', 'credit')), ('company_id', '=', company_id)]",
        default=lambda self: self.env.company[f'alb_{self._alb_prefix}_payment_journal_id'])
    payment_amount = fields.Monetary(
        string='Amount to Pay', currency_field='currency_id',
        help="Leave 0 to pay the full invoice amount.")
    note = fields.Text(string='Notes')

    # ------------------------------------------------------------------
    # ORM
    # ------------------------------------------------------------------
    @api.model_create_multi
    def create(self, vals_list):
        for vals in vals_list:
            if vals.get('name', 'New') == 'New':
                vals['name'] = self.env['ir.sequence'].next_by_code(self._name) or 'New'
        return super().create(vals_list)

    def write(self, vals):
        if not self.env.context.get('alb_engine') and not set(vals) <= self._alb_free_fields:
            locked = self.filtered(lambda r: r.state != 'draft')
            if locked:
                raise UserError(_(
                    "%s cannot be modified once validated or cancelled. Reset it to draft first.",
                    ', '.join(locked.mapped('name'))))
        return super().write(vals)

    def copy(self, default=None):
        """A user who may not see prices still gets an exact copy, prices included."""
        if default or self._alb_sees_prices():
            return super().copy(default)
        self.check_access('read')
        self.browse().check_access('create')
        return super(AdvanceLogisticsMixin, self.sudo()).copy().sudo(False)

    @api.ondelete(at_uninstall=False)
    def _unlink_except_processed(self):
        if any(r.state == 'validated' for r in self):
            raise UserError(_("A validated document cannot be deleted. Cancel it first."))

    # ------------------------------------------------------------------
    # Prices
    # ------------------------------------------------------------------
    @api.model
    def _alb_sees_prices(self):
        return self.env.user.has_group(self._alb_price_group)

    # ------------------------------------------------------------------
    # Public actions
    # ------------------------------------------------------------------
    def action_validate(self):
        """Run the automation chain for each draft document.

        Every document is processed inside its own savepoint, so that a failure
        in any step (stock shortage, accounting lock date, missing tax, ...)
        rolls back *everything* created for that document and leaves it in draft.
        With a single record the original error is raised as is; with several
        records the failures are collected and reported at the end while the
        successful ones are kept.
        """
        records = self.filtered(lambda r: r.state == 'draft')
        if not records:
            raise UserError(_("Only draft documents can be validated."))
        if not self._alb_sees_prices():
            # orders, invoices and payments are out of reach of this user: the engine makes them
            records.check_access('write')
            records = records.sudo()
        errors = []
        for rec in records:
            try:
                with self.env.cr.savepoint():
                    rec.lock_for_update()
                    rec.with_context(alb_engine=True)._alb_validate_one()
            except UserError as exc:
                if len(records) == 1:
                    raise
                errors.append("%s: %s" % (rec.name, exc.args[0]))
            except Exception as exc:  # noqa: BLE001 - report unexpected errors per document
                if len(records) == 1:
                    raise
                _logger.exception("Advance logistics validation failed for %s", rec.name)
                errors.append("%s: %s" % (rec.name, exc))
        if errors:
            return {
                'type': 'ir.actions.client', 'tag': 'display_notification',
                'params': {
                    'title': _("Some documents could not be validated"),
                    'message': "\n".join(errors), 'type': 'warning', 'sticky': True,
                },
            }
        return True

    def action_cancel(self):
        """Reverse the whole chain (payments, invoices, transfers, order) and cancel."""
        if not self.env.su and not self._alb_sees_prices():
            raise AccessError(_("Only a user who may see prices can cancel a validated document."))
        for rec in self.filtered(lambda r: r.state == 'validated'):
            with self.env.cr.savepoint():
                rec.with_context(alb_engine=True)._alb_cancel_one()
        return True

    def action_draft(self):
        """Reset a cancelled document to draft (links to cancelled records are kept for audit)."""
        self.filtered(lambda r: r.state == 'cancelled').with_context(alb_engine=True).write({'state': 'draft'})
        return True

    # ------------------------------------------------------------------
    # Engine
    # ------------------------------------------------------------------
    def _alb_validate_one(self):
        """Create the full chain of standard documents for one pre-document.

        Order of operations (all in the caller's savepoint):

        1. functional checks (lines, journal);
        2. create the sale/purchase order, apply promotions, check stock
           (kits exploded into components), then confirm it;
        3. bring the generated transfers to the state set in the settings;
        4. create the invoice/bill (always for the full document quantity,
           regardless of the product invoicing policy) and post it if configured;
        5. register the payment when ``payment_mode`` is *immediate*;
        6. link everything back to this document and flag it as validated.
        """
        self.ensure_one()
        self._alb_check()
        order = self._alb_create_order()
        self._alb_apply_promotions(order)
        # Checked on the *order* lines: promotions (free products) and kits
        # (components) are only known once the order exists.
        self._alb_check_stock(order)
        self._alb_link(order)
        self._alb_confirm_order(order)
        pickings = self._alb_get_pickings(order)
        self._alb_link(pickings)
        self._alb_process_pickings(pickings)
        invoice = self._alb_create_invoice(order)
        self._alb_link(invoice)
        payments = self._alb_register_payment(invoice)
        self._alb_link(payments)
        self.write({'state': 'validated'})
        self.message_post(body=_(
            "Validated: %(order)s, %(pickings)s, %(invoice)s",
            order=order.display_name,
            pickings=', '.join(pickings.mapped('name')) or '-',
            invoice=invoice.display_name))

    def _alb_check(self):
        self.ensure_one()
        if not self._alb_lines():
            raise UserError(_("Add at least one line to %s.", self.name))
        if any(line.qty <= 0 for line in self._alb_lines()):
            raise UserError(_("All quantities must be strictly positive in %s.", self.name))
        if self.payment_mode == 'immediate' and not self.payment_journal_id:
            raise UserError(_("Select a payment journal for immediate payment."))
        if self.payment_amount < 0:
            raise UserError(_("The amount to pay cannot be negative."))

    def _alb_link(self, records):
        """Write the back-reference of this document on standard records."""
        if records:
            records.write({self._alb_link_field: self.id})

    def _alb_process_pickings(self, pickings):
        """Bring pickings to the state selected in the company settings.

        * ``waiting``: left as generated by the order confirmation;
        * ``draft``: reservations are released and moves put back in draft
          (stock.picking has no native "back to draft" once confirmed);
        * ``done``: demand is fully processed and the picking validated.
        """
        mode = self._alb_setting('picking_mode')
        if not pickings or mode == 'waiting':
            return
        if mode == 'draft':
            pickings.do_unreserve()
            pickings.move_ids.write({'state': 'draft'})
            return
        for picking in pickings:
            picking.action_confirm()
            picking.action_assign()
            for move in picking.move_ids.filtered(lambda m: m.state not in ('done', 'cancel')):
                move.quantity = move.product_uom_qty
                move.picked = True
            result = picking.with_context(skip_backorder=True).button_validate()
            if result is not True or picking.state != 'done':
                raise UserError(_(
                    "Transfer %s could not be validated automatically "
                    "(tracking information or manual operation required).", picking.name))

    def _alb_create_invoice(self, order):
        """Create the invoice/bill from the order, full document quantities."""
        vals = self._alb_prepare_invoice_vals(order)
        vals['invoice_date'] = self.date
        vals['date'] = self.date
        move = self.env['account.move'].with_context(
            default_move_type=vals['move_type']).create(vals)
        if self._alb_setting('invoice_mode') == 'posted' or self.payment_mode == 'immediate':
            move.action_post()
        return move

    def _alb_register_payment(self, invoice):
        """Register and reconcile the payment on the posted invoice (immediate mode)."""
        if self.payment_mode != 'immediate':
            return self.env['account.payment']
        wizard_vals = {'journal_id': self.payment_journal_id.id, 'payment_date': self.date}
        if self.payment_amount:
            wizard_vals['amount'] = self.payment_amount
        wizard = self.env['account.payment.register'].with_context(
            active_model='account.move', active_ids=invoice.ids).create(wizard_vals)
        return wizard._create_payments().with_env(self.env)  # Odoo drops the rights the engine runs with

    def _alb_cancel_one(self):
        """Reverse generated documents in dependency order: payments, invoices, transfers, order."""
        self.ensure_one()
        for payment in self.payment_ids:
            if payment.state != 'canceled':
                if payment.state != 'draft':
                    payment.action_draft()
                payment.action_cancel()
        for move in self.invoice_ids:
            if move.state == 'posted':
                move.button_draft()
            if move.state != 'cancel':
                move.button_cancel()
        for picking in self.picking_ids:
            if picking.state == 'done':
                self._alb_return_picking(picking)
            elif picking.state != 'cancel':
                picking.action_cancel()
        self._alb_cancel_order()
        self.write({'state': 'cancelled'})

    def _alb_return_picking(self, picking):
        ret = picking._create_return()
        # ``_create_return`` builds zero-demand moves (the standard wizard fills them in).
        for move in ret.move_ids:
            move.product_uom_qty = move.origin_returned_move_id.quantity
        ret.action_confirm()
        ret.action_assign()
        for move in ret.move_ids:
            move.quantity = move.product_uom_qty
            move.picked = True
        ret.with_context(skip_backorder=True).button_validate()
        ret.write({self._alb_link_field: self.id})

    # ------------------------------------------------------------------
    # Hooks to implement
    # ------------------------------------------------------------------
    def _alb_setting(self, name):
        """Return the company setting ``alb_<delivery|receipt>_<name>`` of this document."""
        self.ensure_one()
        return self.company_id['alb_%s_%s' % (self._alb_prefix, name)]

    def _alb_lines(self):
        raise NotImplementedError

    def _alb_check_stock(self, order):
        """Hook: validate stock availability of the (still draft) order."""

    def _alb_apply_promotions(self, order):
        """Hook: apply promotions / coupons on the (still draft) order."""

    def _alb_create_order(self):
        raise NotImplementedError

    def _alb_confirm_order(self, order):
        raise NotImplementedError

    def _alb_get_pickings(self, order):
        raise NotImplementedError

    def _alb_prepare_invoice_vals(self, order):
        raise NotImplementedError

    def _alb_cancel_order(self):
        raise NotImplementedError

from odoo import fields, models
from odoo.tools import SQL

# One template for both directions; only table / column names differ.
# ``{not_kit}`` / ``{not_reward}`` fragments depend on the installed modules (mrp, sale_loyalty).
_KIND_QUERY = """
    SELECT {id_expr} AS id,
           '{kind}' AS kind,
           d.id AS doc_id,
           d.name AS name,
           d.partner_id AS partner_id,
           d.company_id AS company_id,
           d.currency_id AS currency_id,
           d.date AS date,
           d.state AS doc_state,
           d.amount_total AS doc_amount,
           {promo_expr} AS promo_amount,
           COALESCE((SELECT SUM(l.qty) FROM {line_table} l WHERE l.{fk} = d.id), 0) AS doc_qty,
           -- goods the document is expected to move: stockable lines, kits excluded.
           -- Stock quantities are compared in the product unit: Odoo moves 24 units for 2 boxes of 12.
           COALESCE((SELECT SUM(l.qty * lu.factor / pu.factor) FROM {line_table} l
                       JOIN product_product pp ON pp.id = l.product_id
                       JOIN product_template pt ON pt.id = pp.product_tmpl_id
                       JOIN uom_uom lu ON lu.id = l.uom_id
                       JOIN uom_uom pu ON pu.id = pt.uom_id
                      WHERE l.{fk} = d.id AND pt.type = 'consu' {not_kit_pp}), 0) AS doc_stock_qty,
           COALESCE((SELECT SUM(ol.{order_qty_col}) FROM {order_line_table} ol
                       JOIN {order_table} o ON o.id = ol.order_id
                      WHERE o.{link_col} = d.id AND o.state != 'cancel'
                        AND ol.display_type IS NULL {not_reward_ol}), 0) AS order_qty,
           COALESCE((SELECT SUM(o.amount_total) FROM {order_table} o
                      WHERE o.{link_col} = d.id AND o.state != 'cancel'), 0) AS order_amount,
           COALESCE((SELECT SUM(m.product_uom_qty * mu.factor / pu.factor) FROM stock_move m
                       JOIN uom_uom mu ON mu.id = m.uom_id
                       JOIN product_product mp ON mp.id = m.product_id
                       JOIN product_template mt ON mt.id = mp.product_tmpl_id
                       JOIN uom_uom pu ON pu.id = mt.uom_id
                       JOIN stock_picking p ON p.id = m.picking_id
                      WHERE p.{link_col} = d.id AND p.return_id IS NULL
                        AND m.state != 'cancel'
                        AND m.{move_line_col} IN (
                            SELECT ol.id FROM {order_line_table} ol
                              JOIN {order_table} o ON o.id = ol.order_id
                              JOIN product_product pp ON pp.id = ol.product_id
                             WHERE o.{link_col} = d.id AND ol.display_type IS NULL
                               {not_reward_ol} {not_kit_pp})), 0) AS move_qty,
           COALESCE((SELECT SUM(m.quantity * mu.factor / pu.factor) FROM stock_move m
                       JOIN uom_uom mu ON mu.id = m.uom_id
                       JOIN product_product mp ON mp.id = m.product_id
                       JOIN product_template mt ON mt.id = mp.product_tmpl_id
                       JOIN uom_uom pu ON pu.id = mt.uom_id
                       JOIN stock_picking p ON p.id = m.picking_id
                      WHERE p.{link_col} = d.id AND p.return_id IS NULL
                        AND m.state = 'done'), 0) AS done_qty,
           COALESCE((SELECT SUM(aml.quantity) FROM account_move_line aml
                       JOIN account_move am ON am.id = aml.move_id
                      WHERE am.{link_col} = d.id AND am.state != 'cancel'
                        AND aml.display_type = 'product' {not_reward_aml}), 0) AS invoiced_qty,
           COALESCE((SELECT SUM(am.amount_total) FROM account_move am
                      WHERE am.{link_col} = d.id AND am.state != 'cancel'), 0) AS invoice_amount,
           COALESCE((SELECT SUM(pay.amount) FROM account_payment pay
                      WHERE pay.{link_col} = d.id AND pay.state NOT IN ('canceled', 'draft')), 0)
               AS paid_amount
      FROM {table} d
"""

_KINDS = [
    dict(kind='delivery', id_expr='d.id * 2', table='advance_delivery',
         line_table='advance_delivery_line', fk='delivery_id', link_col='advance_delivery_id',
         order_table='sale_order', order_line_table='sale_order_line', order_qty_col='product_uom_qty',
         move_line_col='sale_line_id', promo_expr='COALESCE(d.promo_amount, 0)'),
    dict(kind='receipt', id_expr='d.id * 2 + 1', table='advance_receipt',
         line_table='advance_receipt_line', fk='receipt_id', link_col='advance_receipt_id',
         order_table='purchase_order', order_line_table='purchase_order_line', order_qty_col='product_qty',
         move_line_col='purchase_line_id', promo_expr='0'),
]


class AdvanceReconciliationReport(models.Model):
    """Compare each validated pre-document with the standard documents it generated.

    Any difference in quantity or amount (manual edit of the order, the transfer
    or the invoice after the automatic generation) raises ``has_discrepancy``.
    """
    _name = 'advance.reconciliation.report'
    _description = 'Pre-Document Reconciliation'
    _auto = False
    _order = 'date desc, id desc'

    kind = fields.Selection([('delivery', 'Pre-Delivery'), ('receipt', 'Pre-Receipt')], readonly=True)
    doc_id = fields.Integer(string='Document ID', readonly=True)
    name = fields.Char(string='Reference', readonly=True)
    partner_id = fields.Many2one('res.partner', readonly=True)
    company_id = fields.Many2one('res.company', readonly=True)
    currency_id = fields.Many2one('res.currency', readonly=True)
    date = fields.Date(readonly=True)
    doc_state = fields.Selection(
        [('draft', 'Draft'), ('validated', 'Validated'), ('cancelled', 'Cancelled')], readonly=True)
    doc_qty = fields.Float(string='Pre-Doc Qty', readonly=True)
    order_qty = fields.Float(string='Order Qty', readonly=True)
    doc_stock_qty = fields.Float(string='Pre-Doc Stock Qty', readonly=True)
    promo_amount = fields.Monetary(string='Promotions', currency_field='currency_id', readonly=True)
    move_qty = fields.Float(string='Transfer Demand', readonly=True)
    done_qty = fields.Float(string='Transfer Done', readonly=True)
    invoiced_qty = fields.Float(string='Invoiced Qty', readonly=True)
    doc_amount = fields.Monetary(string='Pre-Doc Amount', currency_field='currency_id', readonly=True)
    order_amount = fields.Monetary(string='Order Amount', currency_field='currency_id', readonly=True)
    invoice_amount = fields.Monetary(string='Invoice Amount', currency_field='currency_id', readonly=True)
    paid_amount = fields.Monetary(string='Paid Amount', currency_field='currency_id', readonly=True)
    qty_diff = fields.Float(string='Qty Diff (max)', readonly=True)
    amount_diff = fields.Monetary(string='Amount Diff (max)', currency_field='currency_id', readonly=True)
    has_discrepancy = fields.Boolean(string='Discrepancy', readonly=True)

    def _kind_query(self, cfg):
        """Fill the per-direction template, depending on the installed optional modules."""
        has_mrp = 'mrp.bom' in self.env
        has_loyalty = 'loyalty.program' in self.env
        kit = (
            "AND NOT EXISTS (SELECT 1 FROM mrp_bom b WHERE b.type = 'phantom' AND b.active"
            " AND b.product_tmpl_id = pp.product_tmpl_id"
            " AND (b.product_id IS NULL OR b.product_id = pp.id))") if has_mrp else ''
        reward = cfg['kind'] == 'delivery' and has_loyalty
        return _KIND_QUERY.format(
            not_kit_pp=kit,
            not_reward_ol="AND ol.reward_id IS NULL" if reward else '',
            not_reward_aml=(
                "AND NOT EXISTS (SELECT 1 FROM sale_order_line_invoice_rel r"
                " JOIN sale_order_line ol ON ol.id = r.order_line_id"
                " WHERE r.invoice_line_id = aml.id AND ol.reward_id IS NOT NULL)") if reward else '',
            **cfg)

    @property
    def _table_sql(self):
        union = " UNION ALL ".join(self._kind_query(kind) for kind in _KINDS)
        return SQL("""(
            SELECT r.*,
                   GREATEST(ABS(r.order_qty - r.doc_qty), ABS(r.move_qty - r.doc_stock_qty),
                            ABS(r.invoiced_qty - r.doc_qty)) AS qty_diff,
                   GREATEST(ABS(r.order_amount - r.doc_amount - r.promo_amount),
                            ABS(r.invoice_amount - r.doc_amount - r.promo_amount)) AS amount_diff,
                   (r.doc_state = 'validated' AND (
                        ABS(r.order_qty - r.doc_qty) > 0.0001
                     OR ABS(r.move_qty - r.doc_stock_qty) > 0.0001
                     OR ABS(r.invoiced_qty - r.doc_qty) > 0.0001
                     OR ABS(r.order_amount - r.doc_amount - r.promo_amount) > 0.01
                     OR ABS(r.invoice_amount - r.doc_amount - r.promo_amount) > 0.01)) AS has_discrepancy
              FROM (%s) r
        )""", SQL(union))

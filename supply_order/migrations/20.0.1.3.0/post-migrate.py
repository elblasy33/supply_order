from odoo import api, SUPERUSER_ID


def migrate(cr, version):
    """Invoices made on one side only (supply order, or its sales/purchase order) now count on the other too."""
    env = api.Environment(cr, SUPERUSER_ID, {})
    env['account.move.line'].search([
        ('display_type', '=', 'product'), '|', '|', ('supply_line_id', '!=', False),
        ('sale_line_ids.supply_line_id', '!=', False), ('purchase_line_id.supply_line_id', '!=', False),
    ])._link_supply_documents()

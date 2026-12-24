def migrate(cr, version):
    """Orders made before the 'with taxes' switch keep the taxes their items already carry."""
    cr.execute("""
        UPDATE supply_order o SET with_taxes = TRUE
         WHERE EXISTS (SELECT 1 FROM supply_order_line l
                         JOIN account_tax_supply_order_line_rel r ON r.supply_order_line_id = l.id
                        WHERE l.order_id = o.id)
    """)

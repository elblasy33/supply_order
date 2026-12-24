def migrate(cr, version):
    """Orders made before the warehouse field: fill it from the transfers they really used."""
    cr.execute("""
        UPDATE supply_order o SET warehouse_id = used.warehouse_id
          FROM (SELECT p.supply_order_id, min(t.warehouse_id) AS warehouse_id
                  FROM stock_picking p JOIN stock_picking_type t ON t.id = p.picking_type_id
                 WHERE p.supply_order_id IS NOT NULL AND p.state != 'cancel' AND t.warehouse_id IS NOT NULL
              GROUP BY p.supply_order_id HAVING count(DISTINCT t.warehouse_id) = 1) used
         WHERE used.supply_order_id = o.id AND o.warehouse_id IS NULL""")

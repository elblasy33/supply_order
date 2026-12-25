{
    'name': 'Advance Logistics Billing',
    'version': '1.2',
    'author': 'Beso',
    'category': 'Inventory/Inventory',
    'summary': 'Pre-Delivery / Pre-Receipt layer that auto-generates orders, transfers, invoices and payments',
    'description': """
Independent logistics layer. Confirming a Pre-Delivery (or Pre-Receipt)
automatically creates, in a single transaction, the sale (purchase) order,
the stock transfers, the customer invoice (vendor bill) and optionally the
payment. Includes a reconciliation report that compares the pre-documents with
the standard documents to detect manual tampering or discrepancies.
""",
    'depends': ['sale_management', 'purchase', 'stock', 'account', 'sale_stock', 'purchase_stock'],
    'data': [
        'security/res_groups.xml',
        'security/ir.access.csv',
        'data/ir_sequence_data.xml',
        'views/product_views.xml',
        'views/advance_delivery_views.xml',
        'views/advance_receipt_views.xml',
        'reports/reconciliation_report.xml',
        'reports/advance_document_report.xml',
        'views/res_config_settings_views.xml',
        'views/menus.xml',
    ],
    'license': 'LGPL-3',
    'installable': True,
    'application': True,
}

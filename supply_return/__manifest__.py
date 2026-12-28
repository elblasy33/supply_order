{
    'name': 'Supply Returns',
    'version': '20.0.1.0.0',
    'category': 'Inventory/Supply Chain',
    'summary': 'Sales returns and purchase returns: one validation moves the stock and posts the credit note',
    'depends': ['supply_api', 'supply_advance'],
    'data': [
        'security/ir.access.csv',
        'data/ir_sequence_data.xml',
        'reports/supply_return_report.xml',
        'views/supply_return_views.xml',
    ],
    'author': 'Elblasy',
    'license': 'LGPL-3',
    'installable': True,
}

{
    'name': 'Treasury Transfer',
    'version': '20.0.1.0.0',
    'category': 'Accounting/Accounting',
    'summary': 'Move money between cash and bank treasuries in one step: both entries are made, posted and matched together',
    'depends': ['supply_cash', 'mail'],
    'data': [
        'security/ir.access.csv',
        'data/ir_sequence_data.xml',
        'report/treasury_transfer_report.xml',
        'views/treasury_transfer_views.xml',
    ],
    'post_init_hook': '_file_past_transfers',
    'author': 'Elblasy',
    'license': 'LGPL-3',
    'installable': True,
}

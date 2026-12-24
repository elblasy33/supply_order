from odoo.tests import tagged

from .test_api import ApiCase


@tagged('post_install', '-at_install')
class TestWarehousePricesPackagings(ApiCase):
    """v4: orders name their warehouse, prices come from Odoo's pricelists, cartons are scanned and counted."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.service.group_ids |= cls.env.ref('purchase.group_purchase_user') | cls.env.ref('sales_team.group_sale_salesman')
        cls.wh2 = cls.env['stock.warehouse'].create({'name': 'Second store', 'code': 'V4S2', 'company_id': cls.company.id})
        cls.carton = cls.env['uom.uom'].create(
            {'name': 'V4 CARTON 12', 'relative_factor': 12, 'relative_uom_id': cls.chips_hot.uom_id.id})
        cls.chips_hot.barcode = '6229990000017'
        cls.env['product.uom'].create({'product_id': cls.chips_hot.id, 'uom_id': cls.carton.id, 'barcode': '16229990000014'})

    def line(self, **kw):
        return dict({'product_id': self.chips_hot.id, 'qty_requested': 1}, **kw)

    def create(self, order_type='sale', lines=None, **kw):
        partner = self.customer if order_type == 'sale' else self.vendor
        return self.api(self.boss).order_create(
            partner_id=partner.id, order_type=order_type, lines=lines or [self.line(price_unit=10)], **kw)

    def count(self, pid, qty):
        api = self.api(self.keeper)
        move = self.ok(api.picking_read(id=pid))['moves'][0]
        return self.ok(api.picking_save(id=pid, lines=[{'move_id': move['id'], 'quantity': qty}]))

    # warehouse ---------------------------------------------------------------------------------------------
    def test_01_with_several_warehouses_the_order_must_name_one(self):
        self.env['ir.default'].set('supply.order', 'warehouse_id', False)
        self.assertEqual(self.bad(self.create(), 'validation_error')['field'], 'warehouse_id')
        self.bad(self.api(self.boss).trade_create(kind='sale', partner_id=self.customer.id, lines=[
            {'product_id': self.chips_hot.id, 'quantity': 1}]), 'validation_error')

    def test_02_goods_leave_from_the_chosen_warehouse(self):
        for warehouse in (self.wh, self.wh2):
            order = self.ok(self.create(warehouse_id=warehouse.id))
            self.assertEqual(order['warehouse']['id'], warehouse.id)
            self.ok(self.api(self.boss).order_action(id=order['id'], action='confirm'))
            done = self.ok(self.api(self.boss).order_action(id=order['id'], action='prepare_transfer'))
            picking = self.env['stock.picking'].browse(done['created']['id'])
            self.assertEqual(picking.picking_type_id.warehouse_id, warehouse)
            sale = self.ok(self.api(self.boss).order_action(id=order['id'], action='create_sale_order'))
            self.assertEqual(self.env['sale.order'].browse(sale['created']['id']).warehouse_id, warehouse)

    def test_03_the_warehouse_changes_until_a_transfer_is_open(self):
        order = self.ok(self.create(warehouse_id=self.wh.id))
        api = self.api(self.boss)
        order = self.ok(api.order_update(id=order['id'], values={'warehouse_id': self.wh2.id, 'supply_ref': 'R-9'}))
        self.assertEqual((order['warehouse']['id'], order['supply_ref']), (self.wh2.id, 'R-9'))
        self.ok(api.order_action(id=order['id'], action='confirm'))
        pid = self.ok(api.order_action(id=order['id'], action='prepare_transfer'))['created']['id']
        self.bad(api.order_update(id=order['id'], values={'warehouse_id': self.wh.id}), 'user_error')
        self.ok(api.picking_cancel(id=pid))
        self.ok(api.order_update(id=order['id'], values={'warehouse_id': self.wh.id}))
        self.bad(api.order_update(id=order['id'], values={'state': 'closed'}), 'validation_error')

    def test_04_sales_and_purchases_use_it_too(self):
        api = self.api(self.boss)
        so = self.ok(api.trade_create(kind='sale', partner_id=self.customer.id, warehouse_id=self.wh2.id,
                                      lines=[{'product_id': self.chips_hot.id, 'quantity': 1}]))
        self.assertEqual(so['warehouse']['id'], self.wh2.id)
        so = self.ok(api.trade_update(kind='sale', id=so['id'], values={'warehouse_id': self.wh.id}))
        self.assertEqual(so['warehouse']['id'], self.wh.id)
        so = self.ok(api.trade_action(kind='sale', id=so['id'], action='confirm'))
        self.assertEqual(self.env['stock.picking'].browse(so['pickings'][0]['id']).picking_type_id.warehouse_id, self.wh)
        self.bad(api.trade_update(kind='sale', id=so['id'], values={'warehouse_id': self.wh2.id}), 'user_error')
        po = self.ok(api.trade_create(kind='purchase', partner_id=self.vendor.id, warehouse_id=self.wh2.id,
                                      lines=[{'product_id': self.chips_hot.id, 'quantity': 1}]))
        po = self.ok(api.trade_action(kind='purchase', id=po['id'], action='confirm'))
        self.assertEqual(self.env['stock.picking'].browse(po['pickings'][0]['id']).picking_type_id.warehouse_id, self.wh2)

    # prices ------------------------------------------------------------------------------------------------
    def test_05_the_partner_pricelist_gives_the_price(self):
        pricelist = self.env['product.pricelist'].create({'name': 'V4 wholesale', 'item_ids': [
            (0, 0, {'applied_on': '3_global', 'compute_price': 'fixed', 'fixed_price': 8, 'min_quantity': 0}),
            (0, 0, {'applied_on': '3_global', 'compute_price': 'fixed', 'fixed_price': 7, 'min_quantity': 100})]})
        self.customer.property_product_pricelist = pricelist
        api = self.api(self.boss)
        quotes = self.ok(api.price_quote(kind='sale', partner_id=self.customer.id, items=[
            {'product_id': self.chips_hot.id, 'quantity': 1}, {'product_id': self.chips_hot.id, 'quantity': 100},
            {'product_id': self.chips_hot.id, 'quantity': 1, 'uom_id': self.carton.id}]))
        self.assertEqual([q['price_unit'] for q in quotes], [8, 7, 96])
        found = self.ok(api.lookup(kind='product', query='6229990000017', role='customer', partner_id=self.customer.id))
        self.assertEqual(found[0]['sale_price'], 8)
        order = self.ok(self.create(lines=[self.line(), self.line(uom_id=self.carton.id)]))  # no price sent
        self.assertEqual([l['price_unit'] for l in order['lines']], [8, 96])

    def test_06_the_vendor_price_gives_the_cost(self):
        self.chips_hot.seller_ids = [(0, 0, {'partner_id': self.vendor.id, 'price': 4, 'min_qty': 0})]
        api = self.api(self.boss)
        quotes = self.ok(api.price_quote(kind='purchase', partner_id=self.vendor.id, items=[
            {'product_id': self.chips_hot.id}, {'product_id': self.chips_hot.id, 'uom_id': self.carton.id},
            {'product_id': self.chips_cheese.id}]))
        self.assertEqual([q['price_unit'] for q in quotes], [4, 48, 6])

    def test_07_another_unit_another_price(self):
        order = self.ok(self.create(lines=[self.line(price_unit=10)]))
        order = self.ok(self.api(self.boss).line_update(line_id=order['lines'][0]['id'], values={'uom_id': self.carton.id}))
        self.assertEqual(order['lines'][0]['price_unit'], 120)

    # packagings --------------------------------------------------------------------------------------------
    def test_08_a_carton_barcode_finds_the_item(self):
        found = self.ok(self.api(self.boss).lookup(kind='product', query='16229990000014', warehouse_id=self.wh.id))
        self.assertEqual(found[0]['id'], self.chips_hot.id)
        self.assertEqual([(b['barcode'], b['ratio']) for b in found[0]['barcodes']], [('16229990000014', 12)])
        self.assertIn(self.carton.id, [u['id'] for u in found[0]['uoms']])
        self.assertEqual(found[0]['available'], 500)

    def test_09_scanning_cartons_and_pieces_on_orders(self):
        self.company.supply_barcode_increment = True
        api = self.api(self.boss)
        order = self.ok(self.create())
        res = self.ok(api.scan(order_id=order['id'], code='16229990000014'))
        self.assertEqual(res['outcome'], 'quantity_increased')
        self.assertEqual([l['qty_requested'] for l in res['order']['lines']], [13], "a carton adds its pieces")
        for kind, partner in (('sale', self.customer), ('purchase', self.vendor)):
            doc = self.ok(api.trade_create(kind=kind, partner_id=partner.id, lines=[
                {'product_id': self.chips_cheese.id, 'quantity': 1}]))
            for code in ('16229990000014', '16229990000014', '6229990000017'):
                res = self.ok(api.trade_scan(kind=kind, order_id=doc['id'], code=code))
            lines = [(l['uom_id'], l['quantity']) for l in res['order']['lines'] if l['product']['id'] == self.chips_hot.id]
            self.assertEqual(lines, [(self.carton.id, 2), (self.chips_hot.uom_id.id, 1)], "a piece never adds a carton")

    def test_10_cartons_are_counted_by_the_piece_without_losing_any(self):
        api = self.api(self.boss)
        order = self.ok(self.create(lines=[self.line(qty_requested=2, uom_id=self.carton.id, price_unit=120)]))
        self.ok(api.order_action(id=order['id'], action='confirm'))
        pid = self.ok(api.order_action(id=order['id'], action='prepare_transfer'))['created']['id']
        move = self.ok(api.picking_read(id=pid))['moves'][0]
        self.assertEqual((move['demand'], move['uom_ratio'], move['pack']['ratio']), (24, 1, 12))
        api_k = self.api(self.keeper)
        first = self.ok(api_k.picking_scan(id=pid, code='16229990000014'))['picking']['moves'][0]
        self.assertEqual(first['quantity'], 12, "counting starts from nothing, not from what is reserved")
        self.assertEqual(self.ok(api_k.picking_scan(id=pid, code='6229990000017'))['picking']['moves'][0]['quantity'], 13)
        self.count(pid, 4)
        rest = self.ok(api_k.picking_validate(id=pid, backorder='create'))['created_backorders'][0]['id']
        self.assertEqual(self.ok(api.picking_read(id=rest))['moves'][0]['demand'], 20)
        self.count(rest, 5)
        last = self.ok(api_k.picking_validate(id=rest, backorder='create'))['created_backorders'][0]['id']
        self.count(last, 15)
        self.ok(api_k.picking_validate(id=last))
        line = self.ok(api.order_read(id=order['id']))
        self.assertEqual((line['lines'][0]['qty_done'], line['lines'][0]['qty_unplanned'], line['fulfillment_state']), (2, 0, 'done'))
        self.ok(api.order_action(id=order['id'], action='create_invoice'))
        final = self.ok(api.order_read(id=order['id']))
        self.assertEqual((final['lines'][0]['qty_invoiced'], final['invoice_state']), (2, 'invoiced'))
        self.assertNotIn('create_invoice', final['allowed_actions'])

    def test_11_returning_part_of_a_carton_returns_whole_pieces(self):
        api = self.api(self.boss)
        order = self.ok(self.create(lines=[self.line(uom_id=self.carton.id, price_unit=120)]))
        self.ok(api.order_action(id=order['id'], action='confirm'))
        pid = self.ok(api.order_action(id=order['id'], action='prepare_transfer'))['created']['id']
        self.count(pid, 12)
        self.ok(self.api(self.keeper).picking_validate(id=pid))
        res = self.ok(api.order_return(id=order['id'], lines=[{'line_id': order['lines'][0]['id'], 'quantity': 0.42}]))
        self.assertEqual(self.env['stock.picking'].browse(res['created']['id']).move_ids.quantity, 5)

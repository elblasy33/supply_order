import functools
import inspect
import json
import logging
from datetime import datetime, time, timedelta

import pytz
from psycopg2 import IntegrityError

import odoo.release as release
from odoo import api, fields, models, _
from odoo.exceptions import AccessDenied, AccessError, MissingError, UserError, ValidationError
from odoo.fields import Domain
from odoo.tools import float_compare, float_is_zero

_logger = logging.getLogger(__name__)

# Which app roles may run which operation (proposal, to be confirmed by the business).
# Applied only when the caller is the integration user: Odoo users keep their normal access rights.
ROLE_MATRIX = {
    'order_create': {'sales', 'manager'},
    'order_from_document': {'sales', 'manager'},
    'confirm': {'sales', 'manager'},
    'cancel': {'sales', 'manager'},
    'reset_draft': {'sales', 'manager'},
    'close': {'manager'},
    'reopen': {'manager'},
    'create_sale_order': {'sales', 'manager'},
    'create_purchase_order': {'sales', 'manager'},
    'prepare_transfer': {'warehouse', 'manager'},
    'create_invoice': {'accountant', 'manager'},
    'line_add': {'sales', 'warehouse', 'manager'},
    'line_update': {'sales', 'warehouse', 'manager'},
    'line_remove': {'sales', 'warehouse', 'manager'},
    'line_substitute': {'warehouse', 'manager'},
    'scan': {'sales', 'warehouse', 'manager'},
    'reconcile': {'accountant', 'manager'},
    'rebate_action': {'accountant', 'manager'},
    'picking_save': {'warehouse', 'manager'},
    'picking_scan': {'warehouse', 'manager'},
    'picking_validate': {'warehouse', 'manager'},
    'picking_return': {'warehouse', 'manager'},
    'picking_cancel': {'warehouse', 'manager'},
    'transfer_create': {'warehouse', 'manager'},
    'set_taxes': {'sales', 'manager'},
    'return': {'warehouse', 'manager'},
    'create_credit_note': {'accountant', 'manager'},
    'workflow_settings': {'manager'},
}
# After confirmation the sales role can no longer change items (warehouse and managers can).
DRAFT_ONLY_ROLES = {'sales'}
LINE_ACTIONS = ('line_add', 'line_update', 'line_remove', 'line_substitute')


class ApiError(Exception):
    """An error the app should show as such (``code`` is one of the contract's error codes)."""

    def __init__(self, code, message, field=None):
        super().__init__(message)
        self.code, self.message, self.field = code, message, field


def _error(code, message, field=None):
    return {'ok': False, 'error': {'code': code, 'message': message, 'field': field or ''}}


def endpoint(write=False):
    """Wrap a service method: business errors become ``{ok: false, error}`` (the transaction part of the
    call is rolled back), successes are ``{ok: true, data}``; writes honour ``idempotency_key``."""
    def decorator(func):
        @functools.wraps(func)
        def wrapper(self, *args, idempotency_key=None, **kwargs):
            name = func.__name__
            key = idempotency_key if write and idempotency_key else None
            if key:
                done = self.env['supply.api.request'].sudo().search(
                    [('key', '=', key), ('user_id', '=', self.env.uid)], limit=1)
                if done:
                    if done.method != name:
                        return _error('conflict', _("This idempotency key was used for another operation."))
                    return json.loads(done.response)
            try:
                with self.env.cr.savepoint():
                    result = {'ok': True, 'data': func(self, *args, **kwargs)}
                    if isinstance(result['data'], dict) and '_page' in result['data']:
                        page = result['data'].pop('_page')
                        result = dict({'ok': True, 'data': page.pop('data')}, **page)
                    if key:
                        self.env['supply.api.request'].sudo().create({
                            'key': key, 'method': name, 'response': json.dumps(result, default=str)})
            except ApiError as exc:
                return _error(exc.code, exc.message, exc.field)
            except (AccessError, AccessDenied) as exc:
                return _error('access_denied', str(exc.args[0]) if exc.args else _("Access denied."))
            except MissingError as exc:
                return _error('not_found', str(exc.args[0]) if exc.args else _("Record not found."))
            except ValidationError as exc:
                return _error('validation_error', str(exc.args[0]) if exc.args else '')
            except UserError as exc:
                return _error('user_error', str(exc.args[0]) if exc.args else '')
            except IntegrityError:
                return _error('conflict', _("The same request is already being processed."))
            return result
        if write:
            # JSON-2 checks the arguments against the signature: ``idempotency_key`` must be part of it
            params = list(inspect.signature(func).parameters.values())
            params.append(inspect.Parameter('idempotency_key', inspect.Parameter.KEYWORD_ONLY, default=None))
            wrapper.__signature__ = inspect.Signature(params)
        return wrapper
    return decorator


class SupplyApi(models.AbstractModel):
    """Thin, id-based facade over the supply order models for the Next.js server (JSON-2).

    No business rule lives here: every method delegates to the service methods of the models and only
    converts records to dictionaries, checks the app role and turns exceptions into envelopes.
    """
    _name = 'supply.api'
    _description = 'Supply Orders API'

    # ------------------------------------------------------------------
    # actor / roles
    # ------------------------------------------------------------------
    def _service_user_id(self):
        return self.env['ir.config_parameter'].sudo().get_int('supply_order.service_user_id')

    def _actor(self):
        """The app user acting through the integration account (empty for a normal Odoo user)."""
        if not self._service_user_id() or self.env.uid != self._service_user_id():
            return self.env['external.user']
        ext_id = self.env.context.get('ext_user_id')
        ext = self.env['external.user'].sudo().browse(int(ext_id)).exists() if ext_id else self.env['external.user']
        return ext if ext.active else self.env['external.user']

    def _role_allows(self, action, order=None):
        """True when the current caller may run ``action`` (always true for a normal Odoo user)."""
        if not self._service_user_id() or self.env.uid != self._service_user_id():
            return True
        ext = self._actor()
        roles = ROLE_MATRIX.get(action)
        if not ext or (roles is not None and ext.role not in roles):
            return False
        if action in LINE_ACTIONS and order is not None and order.state != 'draft' and ext.role in DRAFT_ONLY_ROLES:
            return False
        return True

    def _require(self, action, order=None):
        if self._role_allows(action, order):
            return
        if not self._actor() and self._service_user_id() == self.env.uid:
            raise ApiError('access_denied', _("The app user is missing or inactive."))
        raise ApiError('access_denied', _("Your role is not allowed to do this."))

    # ------------------------------------------------------------------
    # records
    # ------------------------------------------------------------------
    def _get(self, model, rid, field='id'):
        record = self.env[model].browse(int(rid or 0)).exists()
        if not record:
            raise ApiError('not_found', _("The record no longer exists."), field)
        record.check_access('read')
        return record

    @staticmethod
    def _iso(value):
        return value.strftime('%Y-%m-%dT%H:%M:%SZ') if value else None

    # ------------------------------------------------------------------
    # serialisation
    # ------------------------------------------------------------------
    def _product(self, product, uom=None, vendor=False):
        """``uom``: the unit already used on the line, kept in the list even if it is no longer offered."""
        if not product:
            return None
        return {'id': product.id, 'name': product.display_name, 'barcode': product.barcode or '',
                'barcodes': [{'barcode': b.barcode, 'uom_id': b.uom_id.id, 'uom': b.uom_id.name,
                              'ratio': b.uom_id._compute_quantity(1, product.uom_id, round=False)}
                             for b in product.product_uom_ids if b.uom_id._has_common_reference(product.uom_id)],
                'tracking': product.tracking or 'none', 'uom': product.uom_id.name, 'uom_id': product.uom_id.id,
                'uoms': self._uoms(product, uom, vendor), 'code': product.default_code or ''}

    def _uoms(self, product, keep=None, vendor=False):
        """Units the item can be counted in, by Odoo's own rule: its unit first, then the packagings set on it
        (plus its vendors' units on a purchase) — not every unit of the same family.
        ``ratio`` = how many of the item's own unit one of that unit holds (price multiplier)."""
        base = product.uom_id
        if not base:
            return []
        # a unit with its own barcode is a unit of the item, whether or not it is also listed as a packaging
        units = base | product._get_available_uoms() | product.product_uom_ids.uom_id
        if vendor:
            units |= product.sudo().seller_ids.filtered(lambda s: s.product_id.id in (False, product.id)).uom_id
        if keep:
            units |= keep
        return [{'id': u.id, 'name': u.name, 'ratio': u._compute_quantity(1, base, round=False)}
                for u in units if u._has_common_reference(base)]

    def _line(self, line):
        lot = line.lot_id
        vendor = line.order_id.order_type == 'purchase'
        return {
            'id': line.id, 'line_no': line.line_no, 'product': self._product(line.product_id, line.uom_id, vendor),
            'requested_product': self._product(line.requested_product_id),
            'substitution_reason': line.substitution_reason or '',
            'origin': line.line_origin, 'note': line.line_note or '',
            'qty_initial': line.qty_initial, 'qty_requested': line.qty_requested, 'qty_change': line.qty_change,
            'qty_done': line.qty_done, 'qty_invoiced': line.qty_invoiced, 'qty_unplanned': line.qty_unplanned,
            'uom': line.uom_id.name, 'uom_id': line.uom_id.id, 'price_unit': line.price_unit, 'discount': line.discount,
            'taxes': line.tax_ids.mapped('name'), 'invoice_group': line.invoice_group_name or '',
            'lot': {'id': lot.id, 'name': lot.name, 'expiration_date': self._iso(lot.expiration_date)} if lot else None,
            'lot_name': line.lot_name or '', 'subtotal': line.price_subtotal,
        }

    def _documents(self, order):
        docs = []
        for so in order.sale_order_ids:
            docs.append({'model': 'sale.order', 'id': so.id, 'name': so.name, 'state': so.state, 'kind': 'sale'})
        for po in order.purchase_order_ids:
            docs.append({'model': 'purchase.order', 'id': po.id, 'name': po.name, 'state': po.state, 'kind': 'purchase'})
        for pick in order.picking_ids:
            kind = {'outgoing': 'delivery', 'incoming': 'receipt'}.get(pick.picking_type_code, 'transfer')
            docs.append({'model': 'stock.picking', 'id': pick.id, 'name': pick.name, 'state': pick.state, 'kind': kind})
        for inv in order.invoice_ids:
            kind = {'out_invoice': 'invoice', 'in_invoice': 'vendor_bill',
                    'out_refund': 'credit_note', 'in_refund': 'vendor_credit_note'}.get(inv.move_type, 'invoice')
            docs.append({'model': 'account.move', 'id': inv.id, 'name': inv.name or '', 'state': inv.state, 'kind': kind})
        return docs

    def _change_log(self, order):
        return [{
            'date': self._iso(entry.create_date), 'type': entry.change_type, 'item': entry.line_desc or '',
            'old': entry.old_value or '', 'new': entry.new_value or '', 'reason': entry.reason or '',
            'user': entry.user_id.name or '', 'app_user': entry.ext_user_id.name or '',
        } for entry in order.change_log_ids.sorted('id', reverse=True)]

    def _allowed_actions(self, order):
        """What the UI may offer now: from the order state and Odoo's own rules, then the caller's role."""
        actions = ['print']
        live_sales = order.sale_order_ids.filtered(lambda s: s.state != 'cancel')
        live_purchases = order.purchase_order_ids.filtered(lambda p: p.state != 'cancel')
        if order.state == 'draft':
            actions += ['edit', 'add_line', 'confirm', 'cancel']
        elif order.state == 'confirmed':
            actions += ['edit', 'add_line', 'substitute', 'close']
            if any(l.qty_unplanned > 0 for l in order.line_ids):
                actions.append('prepare_transfer')
            if order.line_ids._get_invoiceable():
                actions.append('create_invoice')
            if not order.line_ids.filtered('qty_done') and not order.invoice_ids.filtered(lambda m: m.state == 'posted'):
                actions.append('cancel')
        elif order.state == 'cancel':
            actions.append('reset_draft')
        elif order.state == 'closed':
            actions.append('reopen')
        if order.state in ('confirmed', 'closed') and any(l.qty_done > 0 for l in order.line_ids):
            actions.append('return')
        if order.state in ('confirmed', 'closed') and order.line_ids._get_refundable():
            actions.append('create_credit_note')
        if order.state in ('draft', 'confirmed') and not live_sales and not live_purchases \
                and not order.invoice_ids.filtered(lambda m: m.state != 'cancel'):
            actions.append('set_taxes')
        if order.state in ('draft', 'confirmed'):
            if order.order_type == 'sale' and not live_sales:
                actions.append('create_sale_order')
            if order.order_type == 'purchase' and not live_purchases:
                actions.append('create_purchase_order')
        matrix_key = {'edit': 'line_update', 'add_line': 'line_add', 'substitute': 'line_substitute', 'print': None}
        return [a for a in actions if matrix_key.get(a, a) is None
                or self._role_allows(matrix_key.get(a, a), order)]

    def _order_data(self, order, detail=True):
        data = {
            'id': order.id, 'name': order.name, 'supply_ref': order.supply_ref or '', 'order_type': order.order_type,
            'state': order.state, 'fulfillment_state': order.fulfillment_state, 'invoice_state': order.invoice_state,
            'partner': {'id': order.partner_id.id, 'name': order.partner_id.name},
            'currency': order.currency_id.name, 'date_order': self._iso(order.date_order),
            'amount_untaxed': order.amount_untaxed, 'amount_tax': order.amount_tax, 'amount_total': order.amount_total,
            'note': order.note or '', 'line_count': len(order.line_ids), 'with_taxes': order.with_taxes,
            'linked_supply_id': order.linked_supply_id.id or None,
            'warehouse': self._warehouse_data(order.warehouse_id),
        }
        if detail:
            data.update(
                lines=[self._line(l) for l in order.line_ids.sorted(lambda l: (l.line_no, l.id))], documents=self._documents(order),
                change_log=self._change_log(order), allowed_actions=self._allowed_actions(order),
                grouping_warning=self._grouping_warning(order),
                uninvoiced_lines=len({line.id for line, _product, _qty in order.line_ids._get_invoiceable()}),
                uninvoiced_amount=order.line_ids._get_uninvoiced_amount())
        return data

    def _grouping_warning(self, order):
        """Same warning as the invoice: groups mixing taxes, units or discounts are not merged when printed."""
        groups = {}
        for line in order.line_ids:
            name = (line.invoice_group_name or '').strip()
            if name:
                groups.setdefault(name, set()).add((tuple(line.tax_ids.ids), line.uom_id.id, line.discount))
        clashing = sorted(name for name, kinds in groups.items() if len(kinds) > 1)
        if not clashing:
            return ''
        return _("These groups mix different taxes, units or discounts, so their items are not merged "
                 "on the printed invoice: %s", ', '.join(clashing))

    # ------------------------------------------------------------------
    # values coming from the app
    # ------------------------------------------------------------------
    LINE_FIELDS = {
        'product_id': 'product_id', 'qty_requested': 'qty_requested', 'price_unit': 'price_unit',
        'discount': 'discount', 'note': 'line_note', 'invoice_group': 'invoice_group_name',
        'lot_id': 'lot_id', 'lot_name': 'lot_name', 'uom_id': 'uom_id',
    }

    @staticmethod
    def _warehouse_data(warehouse):
        return {'id': warehouse.id, 'name': warehouse.name} if warehouse else None

    def _warehouse(self, warehouse_id):
        """The chosen warehouse; the only one (or the default set in Odoo) when none is sent; else an error:
        guessing would move the wrong stock."""
        if warehouse_id:
            warehouse = self._get('stock.warehouse', warehouse_id, 'warehouse_id')
            if warehouse.company_id != self.env.company:
                raise ApiError('validation_error', _("This warehouse belongs to another company."), 'warehouse_id')
            return warehouse
        default = self.env['supply.order'].default_get(['warehouse_id']).get('warehouse_id')
        if not default:
            raise ApiError('validation_error', _("Choose the warehouse."), 'warehouse_id')
        return self.env['stock.warehouse'].browse(default)

    def _header_vals(self, values, fields_map):
        """Header values sent by the app, by Odoo field name (``warehouse_id`` checked)."""
        unknown = set(values or {}) - set(fields_map) - {'warehouse_id'}
        if unknown:
            raise ApiError('validation_error', _("Unknown field: %s", ', '.join(sorted(unknown))), sorted(unknown)[0])
        vals = {fields_map[k]: (v or '').strip() or False for k, v in (values or {}).items() if k in fields_map}
        if 'warehouse_id' in (values or {}):
            if not values['warehouse_id']:
                raise ApiError('validation_error', _("Choose the warehouse."), 'warehouse_id')
            vals['warehouse_id'] = self._warehouse(values['warehouse_id']).id
        return vals

    def _line_vals(self, values):
        unknown = set(values or {}) - set(self.LINE_FIELDS)
        if unknown:
            raise ApiError('validation_error', _("Unknown line field: %s", ', '.join(sorted(unknown))),
                           sorted(unknown)[0])
        return {self.LINE_FIELDS[k]: v for k, v in (values or {}).items()}

    def _reason(self, reason):
        return {'change_reason': reason or ''}

    # ------------------------------------------------------------------
    # orders
    # ------------------------------------------------------------------
    # ---- lists: period and order ----------------------------------------------------------------
    def _search_period(self, field, date_from=None, date_to=None, is_date=False):
        """Records of the days ``date_from``..``date_to`` (both included), days of the caller's time zone."""
        days = []
        for name, value in (('date_from', date_from), ('date_to', date_to)):
            try:
                days.append(fields.Date.to_date(value) if value else None)
            except ValueError:
                raise ApiError('validation_error', _("A date is written as YYYY-MM-DD."), name)
        first, last = days
        if is_date:
            low, high, below = first, last, '<='
        else:
            tz = self._dash_tz()
            utc = lambda day: tz.localize(datetime.combine(day, time.min)).astimezone(pytz.utc).replace(tzinfo=None)
            low, high, below = first and utc(first), last and utc(last + timedelta(days=1)), '<'
        domain = Domain.TRUE
        if low:
            domain &= Domain(field, '>=', low)
        if high:
            domain &= Domain(field, below, high)
        return domain

    def _search_sort(self, sort, date, amount, partner='partner_id', default=None):
        """``sort`` is one of a fixed list, never text from the caller put into the query."""
        orders = {'new': '%s desc, id desc' % date, 'old': '%s, id' % date, 'partner': '%s, id desc' % partner}
        if amount:
            orders.update(high='%s desc, id desc' % amount, low='%s, id desc' % amount)
        if sort and sort not in orders:
            raise ApiError('validation_error', _("Unknown sort: %s", sort), 'sort')
        return orders.get(sort) or default or orders['new']

    @api.model
    @api.readonly
    @endpoint()
    def order_search(self, query=None, state=None, order_type=None, invoice_state=None, offset=0, limit=50,
                     date_from=None, date_to=None, sort=None):
        domain = self._search_period('date_order', date_from, date_to)
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('supply_ref', 'ilike', query)
                       | Domain('partner_id.name', 'ilike', query) | Domain('line_ids.product_id.name', 'ilike', query))
        if state:
            domain &= Domain('state', 'in', state)
        if order_type:
            domain &= Domain('order_type', '=', order_type)
        if invoice_state:
            domain &= Domain('invoice_state', '=', invoice_state)
        Order = self.env['supply.order']
        limit = max(1, min(int(limit or 50), 200))
        orders = Order.search(domain, offset=int(offset or 0), limit=limit, order=self._search_sort(sort, 'date_order', 'amount_total'))
        return {'_page': {'data': [self._order_data(o, detail=False) for o in orders],
                          'total': Order.search_count(domain), 'offset': int(offset or 0), 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def order_read(self, id):
        return self._order_data(self._get('supply.order', id))

    @api.model
    @endpoint(write=True)
    def order_create(self, partner_id, order_type, supply_ref=None, linked_supply_id=None, note=None, lines=None,
                     with_taxes=False, warehouse_id=None):
        self._require('order_create')
        if order_type not in ('sale', 'purchase'):
            raise ApiError('validation_error', _("order_type must be 'sale' or 'purchase'."), 'order_type')
        self._get('res.partner', partner_id, 'partner_id')
        vals = {'partner_id': partner_id, 'order_type': order_type, 'supply_ref': supply_ref or False,
                'note': note or False, 'with_taxes': bool(with_taxes),
                'warehouse_id': self._warehouse(warehouse_id).id}
        if linked_supply_id:
            vals['linked_supply_id'] = self._get('supply.order', linked_supply_id, 'linked_supply_id').id
        vals['line_ids'] = [(0, 0, self._line_vals(l)) for l in (lines or [])]
        return self._order_data(self.env['supply.order'].create(vals))

    @api.model
    @endpoint(write=True)
    def order_update(self, id, values):
        """Change the header: ``warehouse_id``, ``supply_ref``, ``note``. The warehouse serves the transfers still to
        be made; it cannot change while one is open."""
        order = self._get('supply.order', id)
        self._require('line_update', order)
        if order.state not in ('draft', 'confirmed'):
            raise ApiError('user_error', _("This order can no longer be changed."))
        vals = self._header_vals(values, {'supply_ref': 'supply_ref', 'note': 'note'})
        if vals.get('warehouse_id', order.warehouse_id.id) != order.warehouse_id.id \
                and order.picking_ids.filtered(lambda p: p.state not in ('done', 'cancel')):
            raise ApiError('user_error', _("Cancel the open transfer first: it was prepared from the other warehouse."),
                           'warehouse_id')
        order.write(vals)
        return self._order_data(order)

    @api.model
    @endpoint(write=True)
    def order_from_document(self, model, id):
        self._require('order_from_document')
        if model not in ('sale.order', 'purchase.order'):
            raise ApiError('validation_error', _("model must be 'sale.order' or 'purchase.order'."), 'model')
        document = self._get(model, id)
        action = document.action_create_supply_order()
        return self._order_data(self.env['supply.order'].browse(action['res_id']))

    ORDER_ACTIONS = {
        'confirm': 'action_confirm', 'cancel': 'action_cancel', 'close': 'action_close',
        'reopen': 'action_reopen',
        'reset_draft': 'action_reset_draft', 'prepare_transfer': 'action_prepare_transfer',
        'create_sale_order': 'action_create_sale_order', 'create_purchase_order': 'action_create_purchase_order',
        'create_invoice': 'action_create_invoice', 'create_credit_note': 'action_create_credit_note',
    }

    @api.model
    @endpoint(write=True)
    def order_action(self, id, action, reason=None):
        if action not in self.ORDER_ACTIONS:
            raise ApiError('validation_error', _("Unknown action: %s", action), 'action')
        order = self._get('supply.order', id)
        self._require(action, order)
        args = (reason,) if action == 'reopen' else ()
        result = getattr(order, self.ORDER_ACTIONS[action])(*args)
        data = self._order_data(order)
        if isinstance(result, models.BaseModel) and result:
            data['created'] = {'model': result._name, 'id': result.id, 'name': result.display_name}
        return data

    # ------------------------------------------------------------------
    # lines
    # ------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def line_add(self, order_id, line, reason=None):
        order = self._get('supply.order', order_id, 'order_id')
        self._require('line_add', order)
        vals = dict(self._line_vals(line), order_id=order.id)
        self.env['supply.order.line'].with_context(**self._reason(reason)).create(vals)
        return self._order_data(order)

    @api.model
    @endpoint(write=True)
    def line_update(self, line_id, values=None, line_no=None, reason=None):
        line = self._get('supply.order.line', line_id, 'line_id')
        self._require('line_update', line.order_id)
        vals = self._line_vals(values)
        if 'product_id' in vals and line.order_id.state != 'draft':
            raise ApiError('user_error', _("Use the substitute operation to change an item after confirmation."),
                           'product_id')
        line = line.with_context(**self._reason(reason))
        if vals:
            line.write(vals)
        if line_no:
            line.write({'line_no': int(line_no)})
        return self._order_data(line.order_id)

    @api.model
    @endpoint(write=True)
    def line_remove(self, line_id, reason=None):
        line = self._get('supply.order.line', line_id, 'line_id')
        order = line.order_id
        self._require('line_remove', order)
        line.with_context(**self._reason(reason)).unlink()
        return self._order_data(order)

    @api.model
    @endpoint(write=True)
    def line_substitute(self, line_id, product_id, reason, return_done=False):
        line = self._get('supply.order.line', line_id, 'line_id')
        self._require('line_substitute', line.order_id)
        if not (reason or '').strip():
            raise ApiError('validation_error', _("A reason is required to substitute an item."), 'reason')
        product = self._get('product.product', product_id, 'product_id')
        line.action_substitute(product, reason, return_done=bool(return_done))
        return self._order_data(line.order_id)

    # ------------------------------------------------------------------
    # scanning
    # ------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def scan(self, order_id, code):
        order = self._get('supply.order', order_id, 'order_id')
        self._require('scan', order)
        code = (code or '').strip()
        if not code:
            raise ApiError('validation_error', _("Nothing was scanned."), 'code')
        product = order._scan_find_product(code) or order._scan_find_packaging(code).product_id
        lots = order._scan_find_lot(code) if not product else order.env['stock.lot']
        before = {l.id: (l.qty_requested, l.lot_id.id, l.lot_name) for l in order.line_ids}
        warning = order._scan_process(code)
        after = {l.id: (l.qty_requested, l.lot_id.id, l.lot_name) for l in order.line_ids}
        order.invalidate_recordset(['line_ids'])
        message = ''
        if warning:
            message = warning['warning']['message']
            outcome = 'unknown' if not (product or lots) else ('ambiguous' if len(lots) > 1 else 'rejected')
        else:
            added = set(after) - set(before)
            changed = [i for i in after if i in before and after[i] != before[i]]
            if product:
                outcome = 'product_added' if added else 'quantity_increased'
            elif lots:
                outcome = 'lot_added' if added else ('lot_attached' if changed and after[changed[0]][1] != before[changed[0]][1]
                                                     else 'quantity_increased')
            else:
                outcome = 'new_lot_name'
        return {'outcome': outcome, 'message': message, 'order': self._order_data(order)}

    # ------------------------------------------------------------------
    # printing
    # ------------------------------------------------------------------
    PRINT_KINDS = {
        'quotation': ('supply.order', 'supply_order.report_supply_quotation'),
        'commercial_bill': ('supply.order', 'invoice_customization.report_commercial_bill'),
        'invoice': ('account.move', 'account.report_invoice'),
    }

    @api.model
    @api.readonly
    @endpoint()
    def document_links(self, kind, order_id=None, invoice_id=None):
        if kind not in self.PRINT_KINDS:
            raise ApiError('validation_error', _("Unknown document kind: %s", kind), 'kind')
        model, _report = self.PRINT_KINDS[kind]
        record = self._get(model, order_id if model == 'supply.order' else invoice_id,
                           'order_id' if model == 'supply.order' else 'invoice_id')
        base = '/supply_api/print/%s/%%s/%s' % (kind, record.id)
        return {'preview': base % 'html', 'pdf': base % 'pdf', 'xlsx': base % 'xlsx'}

    # ------------------------------------------------------------------
    # alerts
    # ------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def alerts(self, kind, filter=None, offset=0, limit=50):
        limit = max(1, min(int(limit or 50), 200))
        offset = int(offset or 0)
        if kind == 'expiry':
            return self._expiry_alerts(filter, offset, limit)
        if kind == 'auto_purchase':
            return self._auto_purchase_alerts(filter, offset, limit)
        raise ApiError('validation_error', _("kind must be 'expiry' or 'auto_purchase'."), 'kind')

    def _expiry_alerts(self, flt, offset, limit):
        now = fields.Datetime.now()
        domain = Domain('expiration_date', '!=', False)
        if flt == 'expired':
            domain &= Domain('expiry_state', '=', 'expired')
        elif flt in ('within_7', 'within_30', 'within_60'):
            days = int(flt.split('_')[1])
            domain &= Domain('expiration_date', '>', now) & Domain('expiration_date', '<=', now + timedelta(days=days))
        else:  # 'alert' or no filter: everything that reached its alert date or expired
            domain &= Domain('expiry_state', 'in', ['alert', 'expired'])
        Lot = self.env['stock.lot']
        lots = Lot.search(domain, offset=offset, limit=limit, order='expiration_date')
        data = [{'id': l.id, 'name': l.name, 'product': self._product(l.product_id),
                 'expiration_date': self._iso(l.expiration_date), 'alert_date': self._iso(l.alert_date),
                 'days_to_expiry': l.days_to_expiry, 'expiry_state': l.expiry_state,
                 'qty': l.product_qty} for l in lots]
        return {'_page': {'data': data, 'total': Lot.search_count(domain), 'offset': offset, 'limit': limit}}

    def _auto_purchase_alerts(self, flt, offset, limit):
        domain = Domain('auto_generated', '=', True)
        if flt == 'to_confirm':
            domain &= Domain('state', 'in', ['draft', 'sent'])
        elif flt == 'to_receive':
            domain &= Domain('state', '=', 'purchase') & Domain('receipt_status', '!=', 'full')
        elif flt == 'late':
            domain &= Domain('is_late_receipt', '=', True)
        Purchase = self.env['purchase.order']
        orders = Purchase.search(domain, offset=offset, limit=limit, order='id desc')
        data = [{'id': p.id, 'name': p.name, 'partner': {'id': p.partner_id.id, 'name': p.partner_id.name},
                 'state': p.state, 'receipt_status': p.receipt_status or '', 'is_late': p.is_late_receipt,
                 'date_planned': self._iso(p.date_planned), 'amount_total': p.amount_total,
                 'auto_source': p.auto_source or '', 'currency': p.currency_id.name,
                 'supply_order': ({'id': p.supply_order_id.id, 'name': p.supply_order_id.name}
                                  if p.supply_order_id else None)} for p in orders]
        return {'_page': {'data': data, 'total': Purchase.search_count(domain), 'offset': offset, 'limit': limit}}

    # ------------------------------------------------------------------
    # autocomplete
    # ------------------------------------------------------------------
    # Arabic letters people type in more than one way (أ/إ/آ/ا, ى/ي, ة/ه): any of them matches the others
    _FOLD = str.maketrans({c: '_' for c in 'اأإآٱىيةه'})

    def _like(self, query):
        """``=ilike`` pattern for ``query``: wildcards typed by the user are literal, Arabic variants match."""
        q = query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        return '%' + q.translate(self._FOLD) + '%'

    def _search_any_language(self, model, text_fields, exact_fields, query, base, limit, order):
        """Search ``text_fields`` in every installed language (a product named in Arabic is found by its
        English name too) plus ``exact_fields``; results keep the caller's language for display."""
        Model = self.env[model]
        if not query:
            return Model.search(base, limit=limit, order=order)
        pattern = self._like(query)
        found = Model.browse()
        langs = self.env['res.lang'].sudo().search([]).mapped('code') or [self.env.lang or 'en_US']
        exact = Domain.OR([Domain(f, 'ilike', query) for f in exact_fields]) if exact_fields else Domain.FALSE
        for lang in langs:
            domain = Domain(base) & (Domain.OR([Domain(f, '=ilike', pattern) for f in text_fields]) | exact)
            found |= Model.with_context(lang=lang).search(domain, limit=limit, order=order)
            if len(found) >= limit:
                break
        return Model.browse(found.ids[:limit])

    @api.model
    @api.readonly
    @endpoint()
    def lookup(self, kind, query=None, limit=20, role=None, partner_id=None, warehouse_id=None):
        """Autocomplete. For items: ``partner_id`` gives that partner's price, ``warehouse_id`` what is available there.
        An empty ``query`` lists the first items (shown as soon as the field gets focus).
        ``role`` (customer/vendor) puts the matching partners first."""
        limit = max(1, min(int(limit or 20), 50))
        query = (query or '').strip()
        if kind == 'product':
            goods = [('type', '=', 'consu')]
            Product = self.env['product.product']
            # what was scanned or typed in full comes first, whatever else contains the same digits
            products = Product.search(Domain(goods) & (
                Domain('barcode', '=', query) | Domain('default_code', '=', query)
                | Domain('product_uom_ids.barcode', '=', query)), limit=limit) if query else Product
            products = (products | self._search_any_language(
                'product.product', ['name'], ['default_code', 'barcode', 'product_uom_ids.barcode'], query,
                goods, limit, 'default_code, name, id'))[:limit]
            partner = self._get('res.partner', partner_id, 'partner_id') if partner_id else self.env['res.partner']
            stock = products
            if warehouse_id:
                stock = products.with_context(warehouse_id=self._get('stock.warehouse', warehouse_id, 'warehouse_id').id)
            available = {p.id: p.free_qty for p in stock}
            result = []
            for p in products:
                data = dict(self._lookup_product(p, role), available=available[p.id])
                if partner and role in ('customer', 'vendor'):
                    quote = self._quote(p, p.uom_id, 1.0, partner, 'purchase' if role == 'vendor' else 'sale')
                    data['cost' if role == 'vendor' else 'sale_price'] = quote['price_unit']
                    data['discount'] = quote['discount']
                result.append(data)
            return result
        if kind == 'partner':
            order = {'customer': 'customer_rank desc, name', 'vendor': 'supplier_rank desc, name'}.get(role, 'name')
            partners = self._search_any_language(
                'res.partner', ['name', 'complete_name'], ['ref', 'phone', 'email', 'vat'], query,
                [('active', '=', True)], limit, order)
            return [{'id': p.id, 'name': p.name, 'ref': p.ref or '', 'phone': p.phone or ''} for p in partners]
        if kind == 'lot':
            return [{'id': l.id, 'name': l.name, 'product': self._product(l.product_id, vendor=role == 'vendor'),
                     'expiration_date': self._iso(l.expiration_date)}
                    for l in self.env['stock.lot'].search([('name', 'ilike', query)], limit=limit)]
        raise ApiError('validation_error', _("kind must be product, partner or lot."), 'kind')

    def _lookup_product(self, product, role=None, uom=None):
        return dict(self._product(product, uom, vendor=role == 'vendor'), sale_price=product.lst_price,
                    cost=product.standard_price, storable=product.is_storable)

    def _quote(self, product, uom, qty, partner, kind):
        return self.env['supply.order.line']._default_price(product, uom, qty, partner, kind)

    @api.model
    @api.readonly
    @endpoint()
    def price_quote(self, kind, items, partner_id=None, warehouse_id=None):
        """The price Odoo gives this partner for each ``{product_id, uom_id?, quantity?}``: pricelist (sale) or
        vendor price, else cost (purchase); with ``warehouse_id``, what is available there too (item's own unit).
        Same order as ``items``."""
        if kind not in ('sale', 'purchase'):
            raise ApiError('validation_error', _("kind must be 'sale' or 'purchase'."), 'kind')
        partner = self._get('res.partner', partner_id, 'partner_id') if partner_id else self.env['res.partner']
        warehouse = self._get('stock.warehouse', warehouse_id, 'warehouse_id') if warehouse_id else None
        result = []
        for item in (items or [])[:300]:
            product = self._get('product.product', item.get('product_id'), 'product_id')
            uom = self.env['uom.uom'].browse(int(item.get('uom_id') or 0)).exists() or product.uom_id
            quote = self._quote(product, uom, float(item.get('quantity') or 1), partner, kind)
            available = product.with_context(warehouse_id=warehouse.id).free_qty if warehouse else None
            result.append(dict(quote, product_id=product.id, uom_id=uom.id, available=available))
        return result

    # ------------------------------------------------------------------
    # app users
    # ------------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def ext_user_sync(self, login, name, role, external_id=None, active=True):
        """Create or update the ``external.user`` that stands for an app account."""
        if self._service_user_id() != self.env.uid and not self.env.user.has_group('supply_order.group_supply_manager'):
            raise ApiError('access_denied', _("Only the integration user may manage app users."))
        if role not in dict(self.env['external.user']._fields['role'].selection):
            raise ApiError('validation_error', _("Unknown role: %s", role), 'role')
        User = self.env['external.user'].sudo().with_context(active_test=False)
        user = User.search([('login', '=', login)], limit=1)
        vals = {'name': name, 'role': role, 'external_id': external_id or False, 'active': bool(active)}
        if user:
            user.write(vals)
        else:
            user = User.create(dict(vals, login=login))
        return {'id': user.id, 'login': user.login, 'name': user.name, 'role': user.role, 'active': user.active}

    OPTIONAL = ('supply_cash', 'supply_advance', 'supply_return')  # extra modules the app uses when present
    SUITE = ('document_enhancement', 'supply_order', 'product_tracking_plus', 'smart_alerts', 'invoice_customization',
             'discounts_rebates', 'smart_reconciliation', 'supply_api')

    @api.model
    @api.readonly
    @endpoint()
    def info(self):
        """What the app needs to know before using this Odoo: version, edition, our modules, the key's user."""
        Module = self.env['ir.module.module'].sudo()
        modules = {m.name: {'state': m.state, 'version': m.latest_version or ''}
                   for m in Module.search([('name', 'in', list(self.SUITE) + list(self.OPTIONAL))])}
        enterprise = bool(Module.search_count([('name', '=', 'web_enterprise'), ('state', '=', 'installed')]))
        service_id = self._service_user_id()
        return {
            'version': release.version, 'major': release.version_info[0],
            'edition': 'enterprise' if enterprise else 'community',
            'database': self.env.cr.dbname,
            'languages': self.env['res.lang'].sudo().search([]).mapped('code'),
            'modules': {name: modules.get(name, {'state': 'missing', 'version': ''}) for name in self.SUITE},
            'optional': {name: modules.get(name, {'state': 'missing', 'version': ''}) for name in self.OPTIONAL},
            'service_user': {'id': self.env.uid, 'login': self.env.user.login, 'name': self.env.user.name,
                             'configured': bool(service_id), 'is_service_user': service_id == self.env.uid},
            'company': {'id': self.env.company.id, 'name': self.env.company.name,
                        'currency': self.env.company.currency_id.name},
        }

    @api.model
    @api.readonly
    @endpoint()
    def whoami(self):
        """The acting app user and what its role allows (for the UI to hide what it cannot do)."""
        ext = self._actor()
        service = self._service_user_id() == self.env.uid
        return {
            'service_user': service,
            'app_user': {'id': ext.id, 'name': ext.name, 'login': ext.login, 'role': ext.role} if ext else None,
            'operations': sorted(a for a in ROLE_MATRIX if self._role_allows(a)),
            'company': {'id': self.env.company.id, 'name': self.env.company.name,
                        'currency': self.env.company.currency_id.name},
        }

    # ------------------------------------------------------------------
    # reconciliation and rebates
    # ------------------------------------------------------------------
    def _reconcile_wizard(self, partner_id, kind, date_from, date_to, allocation_order='due'):
        if kind not in ('customer', 'vendor'):
            raise ApiError('validation_error', _("kind must be 'customer' or 'vendor'."), 'kind')
        self._get('res.partner', partner_id, 'partner_id')
        wizard = self.env['smart.reconcile.wizard'].create({
            'partner_id': partner_id, 'kind': kind, 'date_from': date_from, 'date_to': date_to,
            'allocation_order': allocation_order})
        wizard.action_load()
        return wizard

    def _open_item(self, item):
        return {
            'id': item.id, 'role': item.role, 'document': {'id': item.move_id.id, 'name': item.move_id.name},
            'date': str(item.date), 'due': str(item.date_maturity) if item.date_maturity else None,
            'open_amount': item.residual, 'currency': item.doc_currency_id.name, 'selected': item.selected}

    @api.model
    @endpoint(write=True)
    def reconcile_load(self, partner_id, kind, date_from, date_to):
        self._require('reconcile')
        wizard = self._reconcile_wizard(partner_id, kind, date_from, date_to)
        return {'invoices': [self._open_item(i) for i in wizard.line_ids.filtered(lambda l: l.role == 'invoice')],
                'payments': [self._open_item(i) for i in wizard.line_ids.filtered(lambda l: l.role == 'payment')]}

    @api.model
    @endpoint(write=True)
    def reconcile_run(self, partner_id, kind, date_from, date_to, invoice_ids, payment_ids=None,
                      allocation_order='due'):
        """``invoice_ids`` are the account.move ids to settle; payments default to all that are open."""
        self._require('reconcile')
        if allocation_order not in ('due', 'invoice'):
            raise ApiError('validation_error', _("allocation_order must be 'due' or 'invoice'."), 'allocation_order')
        wizard = self._reconcile_wizard(partner_id, kind, date_from, date_to, allocation_order)
        wanted = set(invoice_ids or [])
        for item in wizard.line_ids.filtered(lambda l: l.role == 'invoice'):
            item.selected = item.move_id.id in wanted
        if payment_ids is not None:
            allowed = set(payment_ids)
            for item in wizard.line_ids.filtered(lambda l: l.role == 'payment'):
                item.selected = item.move_id.id in allowed
        if not wanted & set(wizard.line_ids.filtered(lambda l: l.role == 'invoice').move_id.ids):
            raise ApiError('nothing_to_do', _("None of the chosen invoices is open in that period."), 'invoice_ids')
        wizard.action_reconcile()
        return {
            'batch': wizard.log_ids[:1].batch or '',
            'pairs': [{'invoice': {'id': l.invoice_id.id, 'name': l.invoice_id.name},
                       'payment': {'id': l.payment_move_id.id, 'name': l.payment_move_id.name},
                       'amount': l.amount, 'invoice_left': l.invoice_residual_after}
                      for l in wizard.log_ids.sorted('id')],
            'remaining': wizard.remaining_total,
        }

    @api.model
    @api.readonly
    @endpoint()
    def rebate_accruals(self, state=None, applies_to=None, offset=0, limit=50):
        domain = Domain.TRUE
        if state:
            domain &= Domain('state', 'in', state)
        if applies_to:
            domain &= Domain('applies_to', '=', applies_to)
        Accrual = self.env['rebate.accrual']
        limit = max(1, min(int(limit or 50), 200))
        offset = int(offset or 0)
        rows = Accrual.search(domain, offset=offset, limit=limit)
        data = [{'id': a.id, 'name': a.name, 'program': a.program_id.name, 'applies_to': a.applies_to,
                 'partner': {'id': a.partner_id.id, 'name': a.partner_id.name},
                 'date_from': str(a.date_from), 'date_to': str(a.date_to), 'turnover': a.base_amount,
                 'reward_type': a.reward_type or '', 'amount': a.amount, 'state': a.state,
                 'credit_note': {'id': a.credit_note_id.id, 'name': a.credit_note_id.name} if a.credit_note_id else None,
                 'free_goods_order': ({'id': a.supply_order_id.id, 'name': a.supply_order_id.name}
                                      if a.supply_order_id else None)} for a in rows]
        return {'_page': {'data': data, 'total': Accrual.search_count(domain), 'offset': offset, 'limit': limit}}

    REBATE_ACTIONS = {'confirm': 'action_confirm', 'settle': 'action_settle',
                      'cancel': 'action_cancel', 'reset_draft': 'action_reset_draft'}

    @api.model
    @endpoint(write=True)
    def rebate_action(self, id, action):
        self._require('rebate_action')
        if action not in self.REBATE_ACTIONS:
            raise ApiError('validation_error', _("Unknown action: %s", action), 'action')
        accrual = self._get('rebate.accrual', id)
        getattr(accrual, self.REBATE_ACTIONS[action])()
        return {'id': accrual.id, 'state': accrual.state, 'amount': accrual.amount,
                'credit_note': {'id': accrual.credit_note_id.id, 'name': accrual.credit_note_id.name}
                if accrual.credit_note_id else None}


class SupplyApiWarehouse(models.AbstractModel):
    """Receipts and deliveries: counting what really moved, lots, validation, returns."""
    _inherit = 'supply.api'

    PICKING_STATES = ('draft', 'waiting', 'confirmed', 'assigned', 'done', 'cancel')

    # ---- serialisation ------------------------------------------------------------------
    def _entry(self, line):
        lot = line.lot_id
        return {'id': line.id, 'quantity': line.quantity, 'lot_name': line.lot_name or '',
                'lot': {'id': lot.id, 'name': lot.name, 'expiration_date': self._iso(lot.expiration_date)} if lot else None}

    def _move(self, move):
        # the unit the order was written in ("2 cartons"), next to the pieces that are counted
        line = move.supply_line_id
        ordered = line.uom_id if line else (move.sale_line_id.product_uom_id or move.purchase_line_id.uom_id)
        base = move.product_id.uom_id
        return {
            'id': move.id, 'uom_id': move.uom_id.id,
            'uom_ratio': move.uom_id._compute_quantity(1, base, round=False),
            'pack': {'name': ordered.name, 'ratio': ordered._compute_quantity(1, base, round=False)}
            if ordered and ordered != move.uom_id and ordered._has_common_reference(base) else None,
            'line_no': move.line_no, 'note': move.line_note or '', 'state': move.state,
            'product': self._product(move.product_id), 'uom': move.uom_id.name,
            'demand': move.product_uom_qty, 'quantity': move.quantity, 'picked': move.picked,
            'entries': [self._entry(l) for l in move.move_line_ids.sorted('id')],
            'auto_lot': bool(move.product_id.tracking and move.product_id.lot_auto_generate),
            'supply_line_id': move.supply_line_id.id or None,
        }

    def _picking_documents(self, picking):
        """The sales order, purchase order and supply order a transfer comes from, whichever of them exist."""
        returned = picking.move_ids.origin_returned_move_id.picking_id
        supply = picking.supply_order_id or picking.sale_id.supply_order_id or picking.purchase_id.supply_order_id \
            or returned.supply_order_id[:1]
        sale, purchase = picking.sale_id or returned.sale_id[:1], picking.purchase_id or returned.purchase_id[:1]
        if not sale and not purchase:
            # delivered straight from the supply order: its own order, when there is no doubt which one
            sales = supply.sale_order_ids.filtered(lambda o: o.state != 'cancel')
            purchases = supply.purchase_order_ids.filtered(lambda o: o.state != 'cancel')
            if supply.order_type == 'sale':
                sale = sales if len(sales) == 1 else sale
            else:
                purchase = purchases if len(purchases) == 1 else purchase
        ref = lambda order: {'id': order.id, 'name': order.name} if order else None
        return {'sale_order': ref(sale), 'purchase_order': ref(purchase),
                'supply_order': {'id': supply.id, 'name': supply.name, 'supply_ref': supply.supply_ref or ''} if supply else None}

    def _picking_data(self, picking, detail=True):
        kind = {'outgoing': 'delivery', 'incoming': 'receipt'}.get(picking.picking_type_code, 'internal')
        source_wh = picking.location_id.warehouse_id
        dest_wh = picking.location_dest_id.warehouse_id
        open_moves = picking.move_ids.filtered(lambda m: m.state not in ('done', 'cancel'))
        data = {
            'id': picking.id, 'name': picking.name, 'state': picking.state, 'kind': kind,
            'partner': {'id': picking.partner_id.id, 'name': picking.partner_id.name} if picking.partner_id else None,
            'origin': picking.origin or '', 'scheduled_date': self._iso(picking.scheduled_date),
            'date_done': self._iso(picking.date_done),
            **self._picking_documents(picking),
            'backorder_of': {'id': picking.backorder_id.id, 'name': picking.backorder_id.name} if picking.backorder_id else None,
            'move_count': len(picking.move_ids),
            'from': {'id': picking.location_id.id, 'name': picking.location_id.display_name,
                     'warehouse': source_wh.name or ''},
            'to': {'id': picking.location_dest_id.id, 'name': picking.location_dest_id.display_name,
                   'warehouse': dest_wh.name or ''},
            'note': picking.note and str(picking.note) or '',
        }
        if detail:
            done_moves = picking.move_ids.filtered(lambda m: m.state == 'done')
            data.update(
                moves=[self._move(m) for m in picking.move_ids.sorted(lambda m: (m.line_no, m.id)) if m.state != 'cancel'],
                backorders=[{'id': b.id, 'name': b.name, 'state': b.state} for b in picking.backorder_ids],
                can_edit=picking.state in ('confirmed', 'assigned', 'waiting') and bool(open_moves),
                can_validate=picking.state in ('confirmed', 'assigned', 'waiting') and bool(open_moves),
                can_cancel=picking.state not in ('done', 'cancel'),
                can_return=picking.state == 'done' and picking.picking_type_code in ('incoming', 'outgoing')
                and any(self._returnable(m) > 0 for m in done_moves),
            )
        return data

    def _returnable(self, move):
        returned = sum(move.returned_move_ids.filtered(lambda r: r.state == 'done').mapped('quantity'))
        return move.quantity - returned

    # ---- queries -----------------------------------------------------------------------------
    @api.model
    @api.readonly
    @endpoint()
    def picking_search(self, query=None, kind=None, state=None, supply_order_id=None, offset=0, limit=50,
                       date_from=None, date_to=None, sort=None):
        domain = Domain('picking_type_code', 'in', ['incoming', 'outgoing', 'internal']) \
            & self._search_period('scheduled_date', date_from, date_to)
        if kind in ('delivery', 'receipt', 'internal'):
            domain &= Domain('picking_type_code', '=', {'delivery': 'outgoing', 'receipt': 'incoming'}.get(kind, kind))
        if state:
            domain &= Domain('state', 'in', state)
        if supply_order_id:
            domain &= Domain('supply_order_id', '=', int(supply_order_id))
        if query:
            domain &= (Domain('name', 'ilike', query) | Domain('origin', 'ilike', query)
                       | Domain('partner_id.name', 'ilike', query) | Domain('supply_ref', 'ilike', query)
                       | Domain('supply_order_id.name', 'ilike', query) | Domain('sale_id.name', 'ilike', query)
                       | Domain('purchase_id.name', 'ilike', query)
                       | Domain('supply_order_id.sale_order_ids.name', 'ilike', query)
                       | Domain('supply_order_id.purchase_order_ids.name', 'ilike', query))
        Picking = self.env['stock.picking']
        limit = max(1, min(int(limit or 50), 200))
        rows = Picking.search(domain, offset=int(offset or 0), limit=limit, 
                              order=self._search_sort(sort, 'scheduled_date', None))
        return {'_page': {'data': [self._picking_data(p, detail=False) for p in rows],
                          'total': Picking.search_count(domain), 'offset': int(offset or 0), 'limit': limit}}

    @api.model
    @api.readonly
    @endpoint()
    def picking_read(self, id):
        return self._picking_data(self._get('stock.picking', id))

    # ---- counting -------------------------------------------------------------------------------
    def _editable_picking(self, picking_id):
        picking = self._get('stock.picking', picking_id, 'id')
        if picking.state in ('done', 'cancel', 'draft'):
            raise ApiError('user_error', _("This transfer is %s: its quantities can no longer be changed.", picking.state))
        return picking

    def _apply_entries(self, move, entries):
        """Make the move lines of ``move`` equal to ``entries`` (quantity per lot) and mark it picked."""
        Lot = self.env['stock.lot']
        product = move.product_id
        tracked = bool(product.tracking)
        outgoing = move.picking_id.picking_type_code in ('outgoing', 'internal')  # lots must already exist
        clean = []
        for entry in entries:
            qty = float(entry.get('quantity') or 0)
            if qty < 0:
                raise ApiError('validation_error', _("A quantity cannot be negative."), 'quantity')
            if qty == 0:
                continue
            vals = {'quantity': qty, 'lot_id': False, 'lot_name': False}
            if tracked and entry.get('lot_id'):
                lot = Lot.browse(int(entry['lot_id'])).exists()
                if not lot or lot.product_id != product:
                    raise ApiError('validation_error', _("This lot does not belong to %s.", product.display_name), 'lot_id')
                vals['lot_id'] = lot.id
            elif tracked and (entry.get('lot_name') or '').strip():
                name = entry['lot_name'].strip()
                lot = Lot.search([('name', '=', name), ('product_id', '=', product.id)], limit=1)
                if lot:
                    vals['lot_id'] = lot.id
                elif outgoing:
                    raise ApiError('validation_error', _("Lot %(lot)s does not exist for %(product)s.", lot=name,
                                                         product=product.display_name), 'lot_name')
                else:
                    vals['lot_name'] = name
            elif not tracked and (entry.get('lot_id') or entry.get('lot_name')):
                raise ApiError('validation_error', _("%s is not tracked by lot.", product.display_name), 'lot_id')
            if tracked and product.tracking == 'serial' and qty != 1:
                raise ApiError('validation_error', _("A serial number is one unit: %s", product.display_name), 'quantity')
            clean.append(vals)
        lines = move.move_line_ids
        used = self.env['stock.move.line']
        for vals in clean:
            has_lot = bool(vals['lot_id'] or vals['lot_name'])
            same = lines.filtered(lambda l: l not in used and (
                (vals['lot_id'] and l.lot_id.id == vals['lot_id']) or (vals['lot_name'] and l.lot_name == vals['lot_name'])))[:1]
            blank = lines.filtered(lambda l: l not in used and not l.lot_id and not l.lot_name)[:1]
            # a lot entry may take over any free reserved line; a lot-less entry only ever uses a lot-less one
            line = (same or blank or lines.filtered(lambda l: l not in used)[:1]) if has_lot else blank
            if line:
                line.write(vals)
            else:
                line = self.env['stock.move.line'].create(dict(move._prepare_move_line_vals(), **vals))
            used |= line
        (lines - used).unlink()
        move.picked = bool(clean)
        return move

    @api.model
    @endpoint(write=True)
    def picking_save(self, id, lines):
        """``lines``: ``[{move_id, quantity}]`` or, for tracked items, ``[{move_id, entries: [{quantity, lot_id | lot_name}]}]``."""
        picking = self._editable_picking(id)
        self._require('picking_save')
        for item in lines or []:
            move = picking.move_ids.filtered(lambda m: m.id == int(item.get('move_id') or 0))
            if not move or move.state in ('done', 'cancel'):
                raise ApiError('not_found', _("This item is not on the transfer."), 'move_id')
            if 'entries' in item:
                entries = item['entries'] or []
            elif move.product_id.tracking and float(item.get('quantity') or 0) > 0:
                entries = [{'quantity': item['quantity']}]  # lot-less quantity: valid for auto-numbered lots
            else:
                entries = [{'quantity': item.get('quantity') or 0}]
            if not move.product_id.tracking:
                qty = sum(float(e.get('quantity') or 0) for e in entries)
                if qty < 0:
                    raise ApiError('validation_error', _("A quantity cannot be negative."), 'quantity')
                move.quantity = qty
                move.picked = qty > 0
            else:
                self._apply_entries(move, entries)
        return self._picking_data(picking)

    @api.model
    @endpoint(write=True)
    def picking_scan(self, id, code):
        picking = self._editable_picking(id)
        self._require('picking_scan')
        code = (code or '').strip()
        if not code:
            raise ApiError('validation_error', _("Nothing was scanned."), 'code')
        moves = picking.move_ids.filtered(lambda m: m.state not in ('done', 'cancel'))
        product = moves.product_id.filtered(lambda p: code in (p.barcode, p.default_code))[:1]
        scanned_uom = product.uom_id
        if not product:
            packaging = moves.product_id.product_uom_ids.filtered(lambda b: b.barcode == code)[:1]
            product, scanned_uom = packaging.product_id, packaging.uom_id
        outcome, message = 'unknown', _("Nothing found for “%s” on this transfer.", code)

        def next_of(item):
            """The item may be on several lines: the first one not yet counted in full takes it, else the last."""
            mine = moves.filtered(lambda m: m.product_id == item).sorted(lambda m: (m.line_no, m.id))
            return mine.filtered(lambda m: not m.picked or float_compare(
                m.quantity, m.product_uom_qty, precision_digits=4) < 0)[:1] or mine[-1:]

        def entries_of(move):
            # what Odoo reserved is a proposal, not a count: counting starts from nothing
            return [{'quantity': l.quantity, 'lot_id': l.lot_id.id, 'lot_name': l.lot_name}
                    for l in move.move_line_ids if move.picked or picking.picking_type_code == 'incoming' and (l.lot_id or l.lot_name)]

        if product:
            move = next_of(product)
            added = scanned_uom._compute_quantity(1.0, move.uom_id, round=False)
            if bool(product.tracking) and not product.lot_auto_generate:
                outcome, message = 'need_lot', _("%s is tracked: scan its lot number.", product.display_name)
            elif not product.tracking:
                move.quantity = (move.quantity if move.picked else 0) + added
                move.picked = True
                outcome, message = 'quantity_increased', ''
            else:
                self._apply_entries(move, [dict(e) for e in entries_of(move) if e['lot_id'] or e['lot_name']]
                                    + [{'quantity': sum(l.quantity for l in move.move_line_ids if not l.lot_id and not l.lot_name and move.picked) + added}])
                outcome, message = 'quantity_increased', ''
        else:
            lots = self.env['stock.lot'].search([('name', '=', code), ('product_id', 'in', moves.product_id.ids)])
            if len(lots) > 1:
                outcome, message = 'ambiguous', _("This lot number exists for several items on the transfer.")
            elif lots:
                move = next_of(lots.product_id)
                entries = entries_of(move)
                hit = next((e for e in entries if e['lot_id'] == lots.id), None)
                if hit:
                    if lots.product_id.tracking == 'serial':
                        outcome, message = 'rejected', _("Serial number %s was already scanned.", code)
                    else:
                        hit['quantity'] += 1
                        self._apply_entries(move, entries)
                        outcome, message = 'lot_entry', ''
                else:
                    entries = [e for e in entries if e['lot_id'] or e['lot_name']] + [{'lot_id': lots.id, 'quantity': 1}]
                    self._apply_entries(move, entries)
                    outcome, message = 'lot_entry', ''
            elif picking.picking_type_code == 'incoming':
                pending = moves.filtered(lambda m: m.product_id.tracking
                                         and not m.move_line_ids.filtered(lambda l: l.lot_id or l.lot_name))[:1] \
                    or moves.filtered(lambda m: m.product_id.tracking)[-1:]
                if pending:
                    entries = [e for e in entries_of(pending) if e['lot_id'] or e['lot_name']] + [{'lot_name': code, 'quantity': 1}]
                    self._apply_entries(pending, entries)
                    outcome, message = 'new_lot_name', ''
        return {'outcome': outcome, 'message': message, 'picking': self._picking_data(picking)}

    # ---- validation, cancellation, returns ------------------------------------------------------------
    @api.model
    @endpoint(write=True)
    def picking_validate(self, id, backorder=None, allow_expired=False):
        """Validate what was counted. When something is short, ``backorder`` must say ``create`` (the rest stays
        to be moved in a new transfer) or ``none`` (the rest is dropped)."""
        picking = self._editable_picking(id)
        self._require('picking_validate')
        moves = picking.move_ids.filtered(lambda m: m.state not in ('done', 'cancel'))
        # reserved is not counted: only what somebody counted (or filled in) moves
        counted = moves.filtered(lambda m: m.picked and float_compare(m.quantity, 0, precision_digits=4) > 0)
        if not counted:
            raise ApiError('nothing_to_do', _("Count at least one item before validating."), 'quantity')
        short = counted.filtered(lambda m: float_compare(m.quantity, m.product_uom_qty, precision_digits=4) < 0) \
            or (moves - counted)
        if short and backorder not in ('create', 'none'):
            raise ApiError('validation_error', _("Some quantities are short: choose whether the rest stays open "
                                                 "(backorder) or is dropped."), 'backorder')
        ctx = {'skip_backorder': True, 'skip_sms': True}
        if backorder == 'none':
            ctx['picking_ids_not_to_backorder'] = picking.ids
        if allow_expired:
            ctx['skip_expired'] = True
        result = picking.with_context(**ctx).button_validate()
        if isinstance(result, dict):
            if result.get('res_model') == 'expiry.picking.confirmation':
                raise ApiError('conflict', _("Some lots are expired. Confirm to receive/deliver them anyway."), 'expired')
            raise ApiError('user_error', _("Odoo asked for an extra confirmation on this transfer; complete it in Odoo."))
        picking.invalidate_recordset()
        data = self._picking_data(picking)
        data['created_backorders'] = [{'id': b.id, 'name': b.name} for b in picking.backorder_ids]
        return data

    @api.model
    @endpoint(write=True)
    def picking_cancel(self, id):
        picking = self._get('stock.picking', id)
        self._require('picking_cancel')
        if picking.state in ('done', 'cancel'):
            raise ApiError('user_error', _("This transfer is already %s.", picking.state))
        picking.action_cancel()
        return self._picking_data(picking)

    @api.model
    @endpoint(write=True)
    def picking_return(self, id, lines=None):
        """Return what a done transfer moved (all of it, or ``[{move_id, quantity}]``) through a return transfer."""
        picking = self._get('stock.picking', id)
        self._require('picking_return')
        if picking.state != 'done' or picking.picking_type_code not in ('incoming', 'outgoing'):
            raise ApiError('user_error', _("Only a done receipt or delivery can be returned."))
        wanted = {int(l['move_id']): float(l['quantity']) for l in lines} if lines else None
        ret = picking._create_return()
        for rmove in ret.move_ids:
            orig = rmove.origin_returned_move_id
            left = self._returnable(orig) if orig.state == 'done' else 0.0
            qty = left if wanted is None else wanted.get(orig.id, 0.0)
            if float_compare(qty, left, precision_digits=4) > 0:
                raise ApiError('validation_error', _("%(item)s: only %(left)s can still be returned.",
                                                     item=orig.product_id.display_name, left=left), 'quantity')
            if float_is_zero(qty, precision_digits=4):
                rmove.unlink()
                continue
            rmove.write({'product_uom_qty': qty, 'to_refund': True, 'supply_line_id': orig.supply_line_id.id,
                         'sale_line_id': orig.sale_line_id.id, 'purchase_line_id': orig.purchase_line_id.id,
                         'rule_id': orig.rule_id.id, 'warehouse_id': orig.warehouse_id.id})
        if not ret.move_ids:
            ret.unlink()
            raise ApiError('nothing_to_do', _("Nothing to return."), 'lines')
        ret.action_confirm()
        ret.action_assign()
        for rmove in ret.move_ids:
            orig = rmove.origin_returned_move_id
            if rmove.product_id.tracking:
                entries, remaining = [], rmove.product_uom_qty
                for line in orig.move_line_ids:
                    take = min(line.quantity, remaining)
                    if take > 0:
                        entries.append({'lot_id': line.lot_id.id, 'lot_name': False if line.lot_id else line.lot_name, 'quantity': take})
                        remaining -= take
                self._apply_entries(rmove, entries)
            else:
                rmove.quantity = rmove.product_uom_qty
                rmove.picked = True
        ret.with_context(skip_backorder=True, skip_sms=True).button_validate()
        data = self._picking_data(picking)
        data['return_picking'] = {'id': ret.id, 'name': ret.name}
        return data

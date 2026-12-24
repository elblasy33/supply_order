"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Ban, Barcode, Camera, CheckCheck, Pencil, Plus, ReceiptText, RotateCcw, Trash2, Undo2, CopyPlus } from "lucide-react";
import { tradeAction, tradeLineAdd, tradeLineRemove, tradeLineUpdate, tradeReturn, tradeScan, tradeSetTaxes, updateTrade } from "@/app/actions/trade";
import { CameraScanner, type ScanResult as CameraResult } from "@/components/camera-scanner";
import { ScanInput } from "@/components/scan-input";
import { HeaderEditor } from "@/components/header-editor";
import { unlockAudio } from "@/lib/scan/feedback";
import { Dialog } from "@/components/dialog";
import { ProductPicker } from "@/components/pickers";
import { badPrice, convertPrice, InsightButton, OrderBrief, Switch, UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Badge, Field, Num, Progress, formatDate, money } from "@/components/ui";
import type { LookupProduct, TradeLine, TradeOrder, TradeScan, Uom, WarehouseRef } from "@/lib/types";
import { useHold } from "@/lib/hold";
import { useT } from "@/lib/i18n/client";
import { INVOICE_STATUS, MOVE_STATUS, TRADE } from "./labels";

type Act = "confirm" | "create_invoice" | "cancel" | "draft";
const ACTIONS: { key: Act; label: string; perm: string; tone: string; icon: React.ReactNode; confirm?: string; ok: string }[] = [
  { key: "confirm", label: "تأكيد الأمر", perm: "confirm", tone: "btn-primary", icon: <CheckCheck className="size-4" />, confirm: "سيُؤكَّد الأمر وتُنشأ أذونات المخزن في أودو (والفاتورة إن كانت تلقائية في سير العمل). متابعة؟", ok: "تم تأكيد الأمر." },
  { key: "create_invoice", label: "إنشاء الفاتورة", perm: "invoice", tone: "btn-primary", icon: <ReceiptText className="size-4" />, ok: "تم إنشاء الفاتورة حسب سياسة الفوترة." },
  { key: "draft", label: "إعادته لعرض سعر", perm: "cancel", tone: "btn-secondary", icon: <RotateCcw className="size-4" />, ok: "عاد الأمر عرض سعر." },
  { key: "cancel", label: "إلغاء", perm: "cancel", tone: "btn-danger", icon: <Ban className="size-4" />, confirm: "سيُلغى الأمر وما لم يُنفَّذ من حركاته وفواتيره المسودة. متابعة؟", ok: "تم إلغاء الأمر." },
];

export function TradeWorkspace({ order, can, warehouses }: { order: TradeOrder; can: string[]; warehouses: WarehouseRef[] }) {
  const t = useT();
  const L = TRADE[order.kind];
  const has = (p: string) => can.includes(`${L.perm}.${p}`);
  const allowed = new Set(order.allowed_actions);
  const router = useRouter();
  const { run, busy } = useAction();
  const [ask, setAsk] = useState<Act | null>(null);
  const [returning, setReturning] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const canEdit = has("edit") && allowed.has("edit");
  const seeInfo = can.includes("prices.cost") || can.includes("prices.sale");
  const hidden = !!order.prices_hidden;
  const confirmed = order.state === "sale" || order.state === "purchase";

  async function go(a: Act) {
    const ui = ACTIONS.find((x) => x.key === a)!;
    const res = await run(`trade-${order.id}-${a}`, (k) => tradeAction(order.kind, order.id, a, k), { success: t(ui.ok) });
    if (res.ok && res.data.notice) router.refresh();
  }
  const visible = ACTIONS.filter((a) => allowed.has(a.key) && has(a.perm));

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        <HeaderEditor id={`trade-${order.kind}-${order.id}`} warehouse={order.warehouse} warehouses={warehouses} reference={order.partner_ref} refLabel={t(L.ref)}
          note={order.note.replace(/<[^>]+>/g, "").trim()} canEdit={canEdit && !confirmed} onSave={(v, k) => updateTrade(order.kind, order.id, v, k)} />
        <div className="card flex flex-wrap items-center gap-2 p-3">
          {visible.map((a) => (
            <button key={a.key} className={a.tone} disabled={busy} onClick={() => (a.confirm ? setAsk(a.key) : go(a.key))}>{a.icon} {t(a.label)}</button>
          ))}
          {allowed.has("return") && has("return") && <button className="btn-secondary" disabled={busy} onClick={() => setReturning(true)}><Undo2 className="size-4" /> {t("مرتجع")}</button>}
          {can.includes(`${L.perm}.edit`) && <Link className="btn-secondary ms-auto order-last" href={`${L.base}/new?like=${order.id}`}><CopyPlus className="size-4" /> {t("طلب جديد مثله")}</Link>}
          {visible.length === 0 && !allowed.has("return") && <span className="px-2 text-sm text-muted">{t("لا توجد إجراءات متاحة لك على هذا الأمر الآن.")}</span>}
        </div>

        {canEdit && (order.state === "draft" || order.state === "sent") && <TradeScanBar order={order} />}

        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-4 font-extrabold">{t("الأصناف")} <span className="num text-sm font-semibold text-muted">({order.lines.length})</span></h2>
          <div className="overflow-x-auto"><table className="stack w-full min-w-[44rem]">
            <thead className="bg-canvas/60"><tr>
              <th className="th">{t("الصنف")}</th><th className="th">{t("الكمية")}</th>
              {confirmed && <th className="th w-40">{order.kind === "sale" ? t("المُسلَّم / المفوتر") : t("المُستلَم / المفوتر")}</th>}
              {!hidden && <><th className="th">{t("السعر")}</th><th className="th">{t("الإجمالي")}</th></>}
              <th className="th w-28"><span className="sr-only">{t("إجراءات")}</span></th></tr></thead>
            <tbody className="divide-y divide-line">{order.lines.map((l) => (
              <LineRow key={l.id} order={order} line={l} confirmed={confirmed} hidden={hidden} canEdit={canEdit} seeInfo={seeInfo}
                editing={editing === l.id} onEdit={() => setEditing(editing === l.id ? null : l.id)} onDone={() => setEditing(null)} />
            ))}</tbody></table></div>
        </section>
        {canEdit && allowed.has("add_line") && <AddLine order={order} hidden={hidden} seeInfo={seeInfo} />}
      </div>

      <aside className="space-y-5">
        <Summary order={order} canSwitch={has("edit") && can.includes("orders.taxes") && allowed.has("set_taxes")} />
        <section className="card p-5">
          <h2 className="mb-3 font-extrabold">{t("المستندات")}</h2>
          {order.pickings.length + order.invoices.length === 0 ? <p className="text-sm text-muted">{t("تُنشأ أذونات المخزن عند التأكيد، والفاتورة حسب سياسة الفوترة.")}</p> : (
            <ul className="space-y-2">
              {order.pickings.map((p) => (
                <li key={`p${p.id}`} className="flex items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 text-sm">
                  <div><p className="font-bold">{p.name}</p><p className="text-xs text-muted">{p.kind === "delivery" ? t("تسليم") : p.kind === "receipt" ? t("استلام") : t("تحويل")} · {p.state}</p></div>
                  {can.includes("warehouse.view") && <a className="btn-ghost px-2 py-1 text-xs font-bold text-brand-700" href={`/warehouse/${p.id}`}>{t("فتح")}</a>}
                </li>))}
              {order.invoices.map((m) => (
                <li key={`m${m.id}`} className="flex items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 text-sm">
                  <div><p className="font-bold">{m.name || t("مسودة")}</p><p className="text-xs text-muted">{m.move_type.endsWith("refund") ? t("إشعار دائن") : t("فاتورة")} · {m.state}</p></div>
                  {can.includes("invoices.view") && <a className="btn-ghost px-2 py-1 text-xs font-bold text-brand-700" href={`/invoices/${m.id}`}>{t("فتح")}</a>}
                </li>))}
            </ul>
          )}
        </section>
      </aside>

      <Dialog open={!!ask} onClose={() => setAsk(null)} title={ask ? t(ACTIONS.find((a) => a.key === ask)!.label) : ""}
        footer={<><button className="btn-secondary" onClick={() => setAsk(null)}>{t("تراجع")}</button>
          <button className={ask === "cancel" ? "btn-danger" : "btn-primary"} disabled={busy} onClick={async () => { const a = ask!; setAsk(null); await go(a); }}>{t("نعم، تابع")}</button></>}>
        <p className="text-sm leading-7">{ask ? t(ACTIONS.find((a) => a.key === ask)!.confirm ?? "") : ""}</p>
        {ask === "confirm" && <OrderBrief partner={order.partner.name} lines={order.lines.length} total={hidden ? null : order.amount_total} currency={order.currency} warehouse={order.warehouse?.name} />}
      </Dialog>
      {returning && <ReturnDialog order={order} onClose={() => setReturning(false)} />}
    </div>
  );
}

function LineRow({ order, line: l, confirmed, hidden, canEdit, seeInfo, editing, onEdit, onDone }: {
  order: TradeOrder; line: TradeLine; confirmed: boolean; hidden: boolean; canEdit: boolean; seeInfo: boolean; editing: boolean; onEdit: () => void; onDone: () => void;
}) {
  const t = useT();
  const { run, busy } = useAction();
  const [removing, setRemoving] = useState(false);
  const draft = order.state === "draft" || order.state === "sent";
  const cols = 3 + (confirmed ? 1 : 0) + (hidden ? 0 : 2);
  return (
    <>
      <tr className={clsx("hover:bg-canvas/40", editing && "bg-brand-50/40")}>
        <td className="td"><p className="font-bold">{l.product.name}</p>
          {l.lot && <p className="text-xs text-muted">{t("تشغيلة")} <span className="num font-semibold text-ink">{l.lot.name}</span>{l.lot.expiration_date && <> {t("· تنتهي")} {formatDate(l.lot.expiration_date)}</>}</p>}
          {!l.lot && l.lot_name && <p className="text-xs text-muted">{t("تشغيلة جديدة")} <span className="num font-semibold text-ink">{l.lot_name}</span></p>}
          {!l.lot && !l.lot_name && l.product.tracking !== "none" && draft && <p className="text-xs text-amber-700">{t("صنف بتتبع: امسح رقم التشغيلة لتحديدها (اختياري)")}</p>}
          {l.note && l.note !== l.product.name && <p className="text-xs text-muted">{l.note}</p>}</td>
        <td className="td whitespace-nowrap" data-l={t("الكمية")}><b><Num v={l.quantity} /></b> <span className="text-xs text-muted">{l.uom}</span></td>
        {confirmed && <td className="td" data-l={order.kind === "sale" ? t("المُسلَّم / المفوتر") : t("المُستلَم / المفوتر")}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><span><Num v={l.qty_moved} /></span><span className="text-xs text-muted"><Num v={l.qty_invoiced} /> {t("مفوتر")}</span></div>
          <Progress done={l.qty_moved} total={l.quantity} /></td>}
        {!hidden && <>
          <td className="td whitespace-nowrap" data-l={t("السعر")}><span className="num">{money.format(l.price_unit)}</span><span className="text-xs text-muted"> / {l.uom}</span>
            {l.discount > 0 && <p className="text-xs text-muted">{t("خصم")} <Num v={l.discount} />%</p>}
            {l.taxes.length > 0 && <p className="text-xs text-muted">{l.taxes.join("، ")}</p>}</td>
          <td className="td whitespace-nowrap font-semibold" data-l={t("الإجمالي")}><span className="num">{money.format(l.subtotal)}</span></td>
        </>}
        <td className="td"><div className="flex items-center justify-end gap-0.5">
          {seeInfo && <InsightButton compact productId={l.product.id} partnerId={order.partner.id} />}
          {canEdit && <button className="btn-ghost px-2 py-1.5" aria-label={t("تعديل")} title={t("تعديل")} onClick={onEdit}><Pencil className="size-4" /></button>}
          {canEdit && draft && <button className="btn-ghost px-2 py-1.5 hover:text-bad" aria-label={t("حذف")} title={t("حذف")} disabled={busy}
            onClick={() => setRemoving(true)}><Trash2 className="size-4" /></button>}
          <Dialog open={removing} onClose={() => setRemoving(false)} title={t("حذف صنف")}
            footer={<><button className="btn-secondary" onClick={() => setRemoving(false)}>{t("تراجع")}</button>
              <button className="btn-danger" disabled={busy} onClick={async () => { const res = await run(`tl-rm-${l.id}`, (k) => tradeLineRemove(order.kind, l.id, k), { success: t("تم حذف الصنف.") }); if (res.ok) setRemoving(false); }}>{t("حذف")}</button></>}>
            <p className="text-sm">{t("سيُحذف")} <b>{l.product.name}</b> {t("من الأمر.")}</p>
          </Dialog>
        </div></td>
      </tr>
      {editing && <tr className="bg-brand-50/40"><td colSpan={cols} className="px-4 pb-4"><EditLine order={order} line={l} hidden={hidden} onDone={onDone} /></td></tr>}
    </>
  );
}

function EditLine({ order, line: l, hidden, onDone }: { order: TradeOrder; line: TradeLine; hidden: boolean; onDone: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const units = l.product.uoms ?? [];
  const [unit, setUnit] = useState<Uom | undefined>(units.find((u) => u.id === l.uom_id));
  const [qty, setQty] = useState(String(l.quantity));
  const [price, setPrice] = useState(String(l.price_unit));
  const [disc, setDisc] = useState(String(l.discount));
  const values: Record<string, number> = {};
  if (Number(qty) !== l.quantity) values.quantity = Number(qty);
  if (unit && unit.id !== l.uom_id) values.uom_id = unit.id;
  if (!hidden && Number(price) !== l.price_unit) values.price_unit = Number(price);
  if (!hidden && Number(disc) !== l.discount) values.discount = Number(disc);
  if (!hidden && values.uom_id && values.price_unit === undefined) values.price_unit = Number(price);
  useHold(Object.keys(values).length > 0);
  async function save() {
    const res = await run(`tl-${l.id}-${JSON.stringify(values)}`, (k) => tradeLineUpdate(order.kind, l.id, values, k), { success: t("تم حفظ التعديل.") });
    if (res.ok) onDone();
  }
  return (
    <div role="group" aria-label={t("تعديل السطر")} className="rounded-xl border border-brand-200 bg-surface p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <Field label={t("الكمية")}><input className="input num" type="number" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <div><span className="label">{t("الوحدة")}</span><UnitSelect className="w-full" label={t("الوحدة")} uoms={units} value={unit?.id}
          onChange={(u) => { if (!hidden) setPrice(String(convertPrice(Number(price), unit, u))); setUnit(u); }} /></div>
        {!hidden && <Field label={t("السعر")}><input className="input num" type="number" min={0} step="any" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>}
        {!hidden && <Field label={t("خصم %")}><input className="input num" type="number" min={0} max={100} step="any" value={disc} onChange={(e) => setDisc(e.target.value)} /></Field>}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onDone}>{t("إلغاء")}</button>
        <button className="btn-primary" disabled={busy || Object.keys(values).length === 0 || !(Number(qty) > 0) || (!hidden && badPrice(price))} onClick={save}>{t("حفظ")}</button>
      </div>
    </div>
  );
}

function AddLine({ order, hidden, seeInfo }: { order: TradeOrder; hidden: boolean; seeInfo: boolean }) {
  const t = useT();
  const L = TRADE[order.kind];
  const { run, busy } = useAction();
  const [product, setProduct] = useState<LookupProduct | null>(null);
  const [unit, setUnit] = useState<Uom | undefined>();
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("");
  // a price nobody typed is left to Odoo, which knows the partner's pricelist for that quantity
  const [priceEdited, setPriceEdited] = useState(false);
  function pick(p: LookupProduct) {
    setPriceEdited(false);
    setProduct(p);
    setUnit(p.uoms?.find((u) => u.id === p.uom_id) ?? p.uoms?.[0]);
    setPrice(String(p[L.priceKey]));
  }
  async function submit() {
    if (!product) return;
    const res = await run(`tl-add-${product.id}-${qty}-${price}-${unit?.id}`, (k) => tradeLineAdd(order.kind, order.id, {
      product_id: product.id, quantity: Number(qty), uom_id: unit?.id, price_unit: hidden || price === "" || !priceEdited ? undefined : Number(price),
    }, k), { success: t("أُضيف الصنف.") });
    if (res.ok) { setProduct(null); setQty("1"); setPrice(""); }
  }
  return (
    <section className="card p-4">
      <h2 className="mb-3 flex items-center gap-2 font-extrabold"><Plus className="size-4" /> {t("إضافة صنف")}</h2>
      <div className={clsx("grid grid-cols-1 gap-3", hidden ? "md:grid-cols-[1fr_6rem_9rem]" : "md:grid-cols-[1fr_6rem_9rem_8rem]")}>
        <Field label={t("الصنف")}><ProductPicker role={TRADE[order.kind].role} key={product ? "p" : "e"} onPick={pick} clearOnPick={false} partnerId={order.partner.id} warehouseId={order.warehouse?.id} priceKey={hidden ? undefined : L.priceKey} /></Field>
        <Field label={t("الكمية")}><input className="input num" type="number" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <div><span className="label">{t("الوحدة")}</span>{product ? <UnitSelect className="w-full" label={t("الوحدة")} uoms={product.uoms} value={unit?.id}
          onChange={(u) => { setPrice(String(convertPrice(Number(price), unit, u))); setUnit(u); }} /> : <span className="text-xs text-muted">—</span>}</div>
        {!hidden && <Field label={t("السعر")}><input className="input num" type="number" min={0} step="any" value={price} onChange={(e) => { setPrice(e.target.value); setPriceEdited(true); }} /></Field>}
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        {seeInfo && product && <InsightButton productId={product.id} partnerId={order.partner.id} />}
        <button className="btn-primary" disabled={busy || !product || !(Number(qty) > 0)} onClick={submit}><Plus className="size-4" /> {t("إضافة للأمر")}</button>
      </div>
    </section>
  );
}

function Summary({ order, canSwitch }: { order: TradeOrder; canSwitch: boolean }) {
  const t = useT();
  const { run, busy } = useAction();
  const confirmed = order.state === "sale" || order.state === "purchase";
  return (
    <section className="card p-5">
      <h2 className="mb-3 font-extrabold">{t("الملخص")}</h2>
      <div className="mb-4">
        {canSwitch
          ? <Switch checked={order.with_taxes} disabled={busy} label={order.with_taxes ? t("الأمر بضرائب") : t("الأمر بدون ضرائب")} hint={t("يمكن التغيير قبل تأكيد الأمر.")}
              onChange={(v) => run(`tt-${order.id}-${v}`, (k) => tradeSetTaxes(order.kind, order.id, v, k), { success: v ? t("أصبح الأمر بضرائب.") : t("أصبح الأمر بدون ضرائب.") })} />
          : <Badge tone={order.with_taxes ? "brand" : "slate"}>{order.with_taxes ? t("بضرائب") : t("بدون ضرائب")}</Badge>}
      </div>
      {order.prices_hidden ? <p className="text-sm text-muted">{t("الأسعار مخفية حسب صلاحياتك.")}</p> : (
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between"><dt className="text-muted">{t("قبل الضريبة")}</dt><dd className="num font-semibold">{money.format(order.amount_untaxed)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">{t("الضريبة")}</dt><dd className="num font-semibold">{money.format(order.amount_tax)}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 text-base"><dt className="font-bold">{t("الإجمالي")}</dt>
            <dd className="font-extrabold"><span className="num">{money.format(order.amount_total)}</span> <span className="text-xs text-muted">{order.currency}</span></dd></div>
        </dl>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {confirmed && <Badge tone={order.move_status === "full" ? "green" : "amber"}>{order.kind === "sale" ? t("التسليم:") : t("الاستلام:")} {t(MOVE_STATUS[order.move_status] ?? order.move_status)}</Badge>}
        <Badge tone={order.invoice_status === "invoiced" ? "green" : order.invoice_status === "to invoice" ? "amber" : "slate"}>{t(INVOICE_STATUS[order.invoice_status] ?? order.invoice_status)}</Badge>
      </div>
      {order.note && <p className="mt-4 whitespace-pre-line rounded-lg bg-canvas p-3 text-sm leading-6">{order.note.replace(/<[^>]+>/g, "")}</p>}
    </section>
  );
}

function ReturnDialog({ order, onClose }: { order: TradeOrder; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const lines = order.lines.filter((l) => l.qty_moved > 0);
  const [qty, setQty] = useState<Record<number, string>>({});
  const chosen = lines.map((l) => ({ line_id: l.id, quantity: Number(qty[l.id] || 0) })).filter((x) => x.quantity > 0);
  const tooMuch = lines.some((l) => Number(qty[l.id] || 0) > l.qty_moved);
  async function submit() {
    const res = await run(`tr-${order.id}-${JSON.stringify(chosen)}`, (k) => tradeReturn(order.kind, order.id, chosen, k), { success: t("تم المرتجع وأُعيدت الكميات للمخزن.") });
    if (res.ok) onClose();
  }
  return (
    <Dialog open onClose={onClose} wide title={order.kind === "sale" ? t("مرتجع من العميل") : t("مرتجع للمورد")}
      footer={<><button className="btn-secondary" onClick={onClose}>{t("تراجع")}</button>
        <button className="btn-primary" disabled={busy || chosen.length === 0 || tooMuch} onClick={submit}><Undo2 className="size-4" /> {t("تنفيذ المرتجع")}</button></>}>
      <p className="mb-3 text-sm text-muted">{t("يُنشأ إذن مرتجع ويُنفَّذ فوراً، ويُخصم من الكمية المسلّمة/المستلمة. الإشعار الدائن يتبع سياسة الفوترة في أودو.")}</p>
      <div className="overflow-x-auto"><table className="stack w-full">
        <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th">{t("المنفّذ")}</th><th className="th w-36">{t("الكمية المرتجعة")}</th></tr></thead>
        <tbody className="divide-y divide-line">{lines.map((l) => (
          <tr key={l.id}><td className="td font-bold">{l.product.name}</td><td className="td" data-l={t("المنفّذ")}><Num v={l.qty_moved} /> <span className="text-xs text-muted">{l.uom}</span></td>
            <td className="td" data-l={t("الكمية المرتجعة")}><input aria-label={t(`الكمية المرتجعة ${l.product.name}`)} className={clsx("input num", Number(qty[l.id] || 0) > l.qty_moved && "border-bad")}
              type="number" min={0} max={l.qty_moved} step="any" value={qty[l.id] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))} /></td></tr>))}</tbody></table></div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- scanning (quotations)
function TradeScanBar({ order }: { order: TradeOrder }) {
  const t = useT();
  const { run } = useAction();
  const [camera, setCamera] = useState(false);
  const TEXT: Record<TradeScan["outcome"], string> = {
    product_added: t("أُضيف الصنف"), quantity_increased: t("زادت الكمية"), lot_attached: t("رُبطت التشغيلة بالصنف"),
    lot_added: t("أُضيفت التشغيلة كسطر"), new_lot_name: t("سُجّل رقم التشغيلة الجديد"), unknown: "", ambiguous: "", rejected: "",
  };
  const process = useCallback(async (code: string): Promise<CameraResult> => {
    const res = await run(`tscan-${Date.now()}-${code}`, (k) => tradeScan(order.kind, order.id, code, k));
    if (!res.ok) return { kind: "error", message: t(res.error) };
    const good = !["unknown", "ambiguous", "rejected"].includes(res.data.outcome);
    return { kind: good ? "ok" : "error", message: good ? `${TEXT[res.data.outcome]} — ${code}` : t(res.data.message) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, order.kind, run, t]);
  return (
    <div className="space-y-3">
      <div className="card p-4">
        <label htmlFor="tscan" className="label flex items-center gap-1.5"><Barcode className="size-4" /> {t("مسح باركود صنف أو رقم تشغيلة")}</label>
        <div className="flex items-start gap-2">
          <div className="flex-1"><ScanInput id="tscan" autoFocus={!camera} label={t("مسح باركود صنف أو رقم تشغيلة")} placeholder={t("امسح أو اكتب ثم Enter")} onScan={process} /></div>
          <button className={clsx("btn-secondary", camera && "border-brand-500 text-brand-700")} onClick={() => { unlockAudio(); setCamera((v) => !v); }} aria-pressed={camera} aria-label={t("كاميرا الجوال")}>
            <Camera className="size-4" /><span className="hidden sm:inline">{t("الكاميرا")}</span>
          </button>
        </div>
      </div>
      {camera && <CameraScanner onCode={process} onClose={() => setCamera(false)} />}
    </div>
  );
}

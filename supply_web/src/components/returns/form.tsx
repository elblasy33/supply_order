"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Camera, FileText, Loader2, Search, Trash2 } from "lucide-react";
import { lookup } from "@/app/actions/orders";
import { returnInvoice, returnInvoices, saveReturn } from "@/app/actions/returns";
import { CameraScanner, type ScanResult } from "@/components/camera-scanner";
import { ScanInput } from "@/components/scan-input";
import { StockNote, useLineQuotes } from "@/components/line-pricing";
import { onlyWarehouse, WarehouseSelect } from "@/components/warehouse-select";
import { PartnerPicker, ProductPicker } from "@/components/pickers";
import { badPrice, convertPrice, PriceNote, Switch, UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Field, Num, formatDate, money } from "@/components/ui";
import { baseUnit, matchProduct, plus, scanQuery, scanTarget } from "@/lib/scan/match";
import { unlockAudio } from "@/lib/scan/feedback";
import type { LookupProduct, Product, ReturnDoc, ReturnInvoiceRef, ReturnKind, ReturnSource, Uom, WarehouseRef } from "@/lib/types";
import { leave, useHold } from "@/lib/hold";
import { useT } from "@/lib/i18n/client";
import { REASONS, RETURN } from "./labels";

type Row = {
  key: string; id?: number; product: Product; qty: string; price: string; disc: string; uom?: Uom; damaged: string; lot: string;
  priceEdited?: boolean; available?: number;
  /** from an invoice: its line, what was sold on it, and what is left of it in the item's own unit */
  from?: { line: number; sold: number; soldUom: string; left: number };
};
const unitOf = (p: Product, id?: number) => p.uoms?.find((u) => u.id === (id ?? p.uom_id)) ?? p.uoms?.[0];
const round = (n: number) => Math.round(n * 10000) / 10000;
const ratio = (r: Row) => r.uom?.ratio ?? 1;

const wholeOf = (n: number) => Math.abs(n - Math.round(n)) < 1e-6;
/** All that is left of an item; eleven pieces of a carton of twelve are counted in pieces, not as 0.9167 of a carton. */
const allLeft = (r: Row): Row => {
  const left = r.from!.left, n = left / ratio(r), base = baseUnit(r.product);
  if (left <= 0) return { ...r, qty: "" };
  if (wholeOf(n) || !base || !wholeOf(left / base.ratio)) return { ...r, qty: String(round(n)) };
  return { ...r, uom: base, price: String(convertPrice(Number(r.price), r.uom, base)), qty: String(round(left / base.ratio)) };
};

/** The items of an invoice as rows, with what a draft already asks for. */
const sourceRows = (s: ReturnSource, doc?: ReturnDoc): Row[] => s.lines.map((l) => {
  const mine = doc?.lines.find((x) => x.invoice_line_id === l.invoice_line_id);
  const uom = unitOf(l.product, mine?.uom_id ?? l.uom_id);
  return {
    key: `i${l.invoice_line_id}`, id: mine?.id, product: l.product, uom, qty: mine ? String(mine.quantity) : "", damaged: mine?.qty_damaged ? String(mine.qty_damaged) : "", lot: mine?.lot_name ?? "",
    price: String(convertPrice(l.price_unit, unitOf(l.product, l.uom_id), uom)), disc: String(l.discount),
    from: { line: l.invoice_line_id, sold: l.quantity, soldUom: l.uom, left: l.returnable },
  };
});

/** New return, or the edition of a draft (`doc`); `source`: the invoice it starts from. */
export function ReturnForm({ kind, can, warehouses, today, doc, source: first, onClose }: {
  kind: ReturnKind; can: string[]; warehouses: WarehouseRef[]; today: string; doc?: ReturnDoc; source?: ReturnSource; onClose?: () => void;
}) {
  const t = useT();
  const L = RETURN[kind];
  const router = useRouter();
  const { run, busy } = useAction();
  const [intent] = useState(() => crypto.randomUUID());
  const [partner, setPartner] = useState<{ id: number; name: string } | null>(doc?.partner ?? first?.partner ?? null);
  const [warehouse, setWarehouse] = useState(String(doc?.warehouse.id ?? first?.warehouse?.id ?? onlyWarehouse(warehouses)));
  const [date, setDate] = useState(doc?.date ?? today);
  const [reason, setReason] = useState(doc?.reason ?? "");
  const [withTaxes, setWithTaxes] = useState(doc && !doc.invoice ? doc.with_taxes : false);
  const [free, setFree] = useState(doc ? !doc.invoice : false); // true: without an invoice
  const [source, setSource] = useState<ReturnSource | null>(first ?? null);
  const [rows, setRows] = useState<Row[]>(() => (first ? sourceRows(first, doc) : (doc?.lines ?? []).map((l) => ({
    key: String(l.id), id: l.id, product: l.product, qty: String(l.quantity), price: String(l.price_unit), disc: String(l.discount), uom: unitOf(l.product, l.uom_id),
    damaged: l.qty_damaged ? String(l.qty_damaged) : "", lot: l.lot_name, priceEdited: true,
  }))));
  const [camera, setCamera] = useState(false);
  const known = useRef(new Map<string, { product: LookupProduct; uom?: Uom }>());
  const seePrice = can.includes(kind === "sale" ? "prices.sale" : "prices.cost");

  useLineQuotes({
    kind, partnerId: free ? partner?.id : undefined, warehouseId: Number(warehouse) || undefined, rows,
    apply: (quoteOf) => setRows((rs) => rs.map((r) => (r.from ? { ...r, available: quoteOf(r)?.available } : { ...r, ...quoteOf(r) }))),
  });

  function setMode(next: boolean) {
    if (next === free) return;
    const go = () => { setFree(next); setSource(null); setRows([]); };
    if (rows.some((r) => Number(r.qty) > 0) && !window.confirm(t("ستُمسح الأصناف التي كتبتها. متابعة؟"))) return;
    go();
  }
  function changePartner(p: { id: number; name: string } | null) {
    setPartner(p);
    if (!free) { setSource(null); setRows([]); }
  }
  async function openInvoice(id: number) {
    const res = await run(`return-invoice-${id}`, () => returnInvoice(kind, id), { refresh: false });
    if (!res.ok) return;
    setSource(res.data);
    setRows(sourceRows(res.data));
    if (res.data.warehouse) setWarehouse(String(res.data.warehouse.id));
  }
  function add(p: LookupProduct, uom = baseUnit(p)) {
    setRows((rs) => {
      const hit = scanTarget(rs, p.id, uom);
      if (hit.index >= 0) return rs.map((r, j) => (j === hit.index ? { ...r, qty: plus(r.qty, hit.add) } : r));
      return [...rs, { key: crypto.randomUUID(), product: p, qty: "1", price: String(convertPrice(p[L.priceKey], baseUnit(p), uom)), disc: "0", uom, damaged: "", lot: "" }];
    });
  }
  async function scanned(c: string): Promise<ScanResult> {
    if (!free) { // only the items of the invoice, counted in the unit scanned
      const hit = matchProduct(rows.map((r) => r.product).filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i), c);
      const mine = hit ? rows.filter((r) => r.product.id === hit.product.id) : [];
      const row = mine.find((r) => (Number(r.qty) || 0) * ratio(r) + (hit?.uom?.ratio ?? 1) <= r.from!.left + 1e-6);
      if (!hit || !mine.length) return { kind: "error", message: t("هذا الصنف ليس على الفاتورة: {0}", { 0: c }) };
      if (!row) return { kind: "error", message: t("لم يتبقَّ منه ما يُرجع على الفاتورة: {0}", { 0: hit.product.name }) };
      const add = (hit.uom?.ratio ?? 1) / ratio(row);
      if (Number.isInteger(round(add))) setRow(row.key, { qty: plus(row.qty, round(add)) });
      else { // a piece of an item sold by the carton: count in pieces from now on
        setRow(row.key, { uom: hit.uom, price: String(convertPrice(Number(row.price), row.uom, hit.uom)), qty: plus(String(round((Number(row.qty) || 0) * ratio(row) / (hit.uom?.ratio ?? 1))), 1) });
      }
      return { kind: "ok", message: `${hit.product.name} +1 ${hit.uom?.name ?? ""}`.trim() };
    }
    let hit = known.current.get(c);
    if (!hit) {
      const res = await lookup("product", scanQuery(c), L.role);
      if (!res.ok) return { kind: "error", message: t(res.error) };
      const found = matchProduct(res.data as LookupProduct[], c);
      if (!found) return { kind: "error", message: t("لا يوجد صنف بهذا الكود: {0}", { 0: c }) };
      hit = found;
      known.current.set(c, hit);
    }
    add(hit.product, hit.uom);
    return { kind: "ok", message: `${hit.product.name} +1 ${hit.uom?.name ?? ""}`.trim() };
  }

  const setRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = free ? rows : rows.filter((r) => Number(r.qty) > 0);
  const tooMany = (r: Row) => !!r.from && Number(r.qty) * ratio(r) > r.from.left + 1e-6;
  const badDamage = (r: Row) => Number(r.damaged) < 0 || Number(r.damaged) > (Number(r.qty) || 0);
  const lotMissing = (r: Row) => kind === "sale" && !r.from && r.product.tracking !== "none" && !r.lot.trim();
  const goods = chosen.reduce((s, r) => s + Number(r.qty) * Number(r.price) * (1 - Number(r.disc) / 100), 0);
  const share = goods * (free ? 0 : source?.discount_rate ?? 0); // of a discount written as a line of its own on the invoice
  const total = goods - share;
  const valid = !!partner && !!warehouse && !!date && !!reason.trim() && chosen.length > 0 && (free || !!source)
    && chosen.every((r) => Number(r.qty) > 0 && !tooMany(r) && !badDamage(r) && !lotMissing(r) && (!seePrice || !!r.from || !badPrice(r.price)));
  const lots = rows.some((r) => r.product.tracking !== "none");

  const entered = JSON.stringify([partner?.id, warehouse, date, reason, withTaxes, free, source?.id, rows.map((r) => [r.product.id, r.qty, r.price, r.disc, r.uom?.id, r.damaged, r.lot])]);
  const [opened] = useState(entered);
  useHold(doc ? entered !== opened : chosen.length > 0 || !!reason.trim() || (!!partner && !first));

  async function submit() {
    if (!partner) return;
    const res = await run(`return-save-${doc?.id ?? intent}`, (k) => saveReturn({
      kind, id: doc?.id, with_taxes: free && withTaxes,
      values: { partner_id: partner.id, warehouse_id: Number(warehouse), date, reason, ...(free ? {} : { invoice_id: source!.id }) },
      lines: chosen.map((r) => ({
        id: r.id, invoice_line_id: r.from?.line, product_id: r.product.id, quantity: Number(r.qty), uom_id: r.uom?.id, lot_name: r.lot.trim() || undefined,
        ...(kind === "sale" ? { qty_damaged: Number(r.damaged) || 0 } : {}),
        ...(seePrice && !r.from ? { price_unit: Number(r.price), discount: Number(r.disc) || 0 } : {}),
      })),
    }, k), { success: t("حُفظت المسودة."), refresh: !!doc });
    if (!res.ok) return;
    if (doc) onClose?.();
    else router.replace(`${L.base}/${res.data.id}`);
  }

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        <section className="card p-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <span className="label">{t(L.partner)}</span>
              {partner ? (
                <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 px-3 py-2">
                  <b>{partner.name}</b><button type="button" className="tap px-2 text-sm font-semibold text-brand-700 hover:underline" onClick={() => changePartner(null)}>{t("تغيير")}</button>
                </div>
              ) : <PartnerPicker role={L.role} onPick={changePartner} placeholder={t(L.partnerPh)} />}
            </div>
            <WarehouseSelect warehouses={warehouses} value={warehouse} onChange={setWarehouse} label={t(kind === "sale" ? "المخزن الذي تدخله البضاعة" : "المخزن الذي تخرج منه البضاعة")} />
            <Field label={t("التاريخ")}><input className="input num" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            {free && can.includes("orders.taxes") && (
              <div className="self-end"><Switch checked={withTaxes} onChange={setWithTaxes} label={withTaxes ? t("بضرائب") : t("بدون ضرائب")} /></div>
            )}
            <div className="md:col-span-2">
              <Field label={t("سبب المرتجع")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <div className="mt-2 flex flex-wrap gap-1.5">{REASONS[kind].map((r) => (
                <button key={r} type="button" aria-pressed={reason === t(r)} className={clsx("chip", reason === t(r) ? "border-brand-fill bg-brand-fill text-white" : "border-line bg-surface hover:border-brand-200")} onClick={() => setReason(t(r))}>{t(r)}</button>
              ))}</div>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="border-b border-line p-5">
            <h2 className="mb-3 font-extrabold">{t("الأصناف")}</h2>
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t("مصدر الأصناف")}>
              {([[false, "من فاتورة سابقة"], [true, "من غير فاتورة"]] as const).map(([v, label]) => (
                <button key={label} type="button" aria-pressed={free === v} className={clsx("btn-secondary", free === v && "border-brand-500 bg-brand-50 text-brand-700")} onClick={() => setMode(v)}>{t(label)}</button>
              ))}
            </div>
            {!free && !source && (partner ? <InvoicePicker key={partner.id} kind={kind} partnerId={partner.id} showAmount={seePrice} busy={busy} onPick={openInvoice} />
              : <p className="text-sm text-muted">{t(kind === "sale" ? "اختر العميل أولاً لتظهر فواتيره." : "اختر المورد أولاً لتظهر فواتيره.")}</p>)}
            {!free && source && (
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
                <FileText className="size-4 text-brand-700" /><b>{source.name}</b><span className="text-muted">{formatDate(source.date)}</span>
                <button type="button" className="tap ms-auto px-2 font-semibold text-brand-700 hover:underline" onClick={() => setRows((rs) => rs.map(allLeft))}>{t("إرجاع كل المتبقي")}</button>
                <button type="button" className="tap px-2 font-semibold text-brand-700 hover:underline" onClick={() => { setSource(null); setRows([]); }}>{t("فاتورة أخرى")}</button>
              </div>
            )}
            {(free || source) && <>
              <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
                {free && <ProductPicker role={L.role} onPick={(p) => add(p)} clearOnPick partnerId={partner?.id} warehouseId={Number(warehouse) || undefined} priceKey={seePrice ? L.priceKey : undefined} />}
                <ScanInput label={t("مسح باركود صنف")} placeholder={t("أو امسح الباركود ثم Enter")} onScan={scanned} />
              </div>
              <button type="button" className={clsx("btn-secondary mt-3", camera && "border-brand-500 text-brand-700")} aria-pressed={camera}
                onClick={() => { unlockAudio(); setCamera((v) => !v); }}><Camera className="size-4" /> {t("مسح بكاميرا الجوال")}</button>
              {camera && <div className="mt-3"><CameraScanner onCode={scanned} onClose={() => setCamera(false)} /></div>}
            </>}
          </div>
          {(free || source) && (rows.length === 0 ? <p className="px-6 py-10 text-center text-muted">{t(free ? "أضف أصنافاً بالبحث." : "لا توجد بضاعة على هذه الفاتورة.")}</p> : (
            <div className="overflow-x-auto"><table className="stack w-full min-w-[44rem]">
              <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th>{!free && <th className="th w-28">{t("المتبقي")}</th>}<th className="th w-28">{t("الكمية المرتجعة")}</th><th className="th w-40">{t("الوحدة")}</th>
                {kind === "sale" && <th className="th w-24">{t("منها تالف")}</th>}{lots && <th className="th w-32">{t("رقم التشغيلة")}</th>}
                {seePrice && <th className="th w-32">{t("السعر")}</th>}{seePrice && free && <th className="th w-24">{t("خصم %")}</th>}{free && <th className="th w-12" />}</tr></thead>
              <tbody className="divide-y divide-line">{rows.map((r) => {
                const gone = !!r.from && r.from.left <= 0;
                return (
                  <tr key={r.key} className={clsx(gone && "opacity-60")}>
                    <td className="td min-w-48 font-bold">{r.product.name}
                      {r.from && <div className="text-xs font-normal text-muted">{t(kind === "sale" ? "المباع" : "المشترى")}: <Num v={r.from.sold} /> {r.from.soldUom}</div>}
                      {gone && <div className="text-xs font-semibold text-warn">{t("رجع كله أو لم يُسلَّم بعد")}</div>}
                      {kind === "purchase" && Number(r.qty) > 0 && <StockNote row={r} rows={chosen} />}</td>
                    {!free && <td className="td whitespace-nowrap" data-l={t("المتبقي")}><Num v={round(r.from!.left / ratio(r))} /> <span className="text-xs text-muted">{r.uom?.name}</span></td>}
                    <td className="td" data-l={t("الكمية المرتجعة")}><input aria-label={`${t("الكمية المرتجعة")}: ${r.product.name}`} className="input num" type="number" min={0} step="any" disabled={gone} value={r.qty} onChange={(e) => setRow(r.key, { qty: e.target.value })} />
                      {tooMany(r) && <p className="mt-1 text-xs font-semibold text-bad">{t("أكثر من المتبقي")}</p>}</td>
                    <td className="td" data-l={t("الوحدة")}><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id}
                      onChange={(u) => setRow(r.key, { uom: u, price: String(convertPrice(Number(r.price), r.uom, u)) })} /></td>
                    {kind === "sale" && <td className="td" data-l={t("منها تالف")}><input aria-label={`${t("منها تالف")}: ${r.product.name}`} className="input num" type="number" min={0} step="any" disabled={gone} value={r.damaged} placeholder="0" onChange={(e) => setRow(r.key, { damaged: e.target.value })} />
                      {badDamage(r) && <p className="mt-1 text-xs font-semibold text-bad">{t("أكثر من المرتجع")}</p>}</td>}
                    {lots && <td className="td" data-l={t("رقم التشغيلة")}>{r.product.tracking === "none" ? "—" : <input aria-label={`${t("رقم التشغيلة")}: ${r.product.name}`} dir="ltr" className="input" value={r.lot} placeholder={lotMissing(r) ? t("مطلوب") : t("تلقائي")} onChange={(e) => setRow(r.key, { lot: e.target.value })} />}</td>}
                    {seePrice && (r.from ? <td className="td whitespace-nowrap" data-l={t("السعر")}><span className="num">{money.format(Number(r.price))}</span>{Number(r.disc) > 0 && <span className="text-xs text-muted"> −{r.disc}%</span>}</td>
                      : <td className="td" data-l={t("السعر")}><input aria-label={t("السعر")} className="input num" type="number" min={0} step="any" value={r.price} onChange={(e) => setRow(r.key, { price: e.target.value, priceEdited: true })} /><PriceNote price={r.price} /></td>)}
                    {seePrice && free && <td className="td" data-l={t("خصم %")}><input aria-label={t("خصم %")} className="input num" type="number" min={0} max={100} step="any" value={r.disc} onChange={(e) => setRow(r.key, { disc: e.target.value, priceEdited: true })} /></td>}
                    {free && <td className="td"><button type="button" className="btn-ghost px-2 hover:text-bad" aria-label={t("حذف")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 className="size-4" /></button></td>}
                  </tr>
                );
              })}</tbody></table></div>
          ))}
        </section>
      </div>

      <aside>
        <section className="card p-5">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{t("عدد الأصناف")}</dt><dd className="num font-semibold">{chosen.length}</dd></div>
            {seePrice && share > 0 && <div className="flex justify-between"><dt className="text-muted">{t("نصيب المرتجع من خصم الفاتورة")}</dt><dd className="num font-semibold">−{money.format(share)}</dd></div>}
            {seePrice && <div className="flex justify-between"><dt className="text-muted">{t("إجمالي تقريبي (قبل الضريبة)")}</dt><dd className="num text-lg font-extrabold">{money.format(total)}</dd></div>}
          </dl>
          <button type="button" className="btn-primary mt-5 w-full py-2.5" disabled={!valid || busy} onClick={submit}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("حفظ كمسودة")}
          </button>
          {onClose && <button type="button" className="btn-secondary mt-2 w-full" disabled={busy} onClick={() => leave(onClose)}>{t("تراجع")}</button>}
          <p className="mt-2 text-xs text-muted">{t("لا يتحرك المخزن ولا الحساب قبل الاعتماد.")}</p>
        </section>
      </aside>
    </div>
  );
}

/** The partner's invoices: the latest ones, or those with that number or item. */
function InvoicePicker({ kind, partnerId, showAmount, busy, onPick }: { kind: ReturnKind; partnerId: number; showAmount: boolean; busy: boolean; onPick: (id: number) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: ReturnInvoiceRef[]; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const res = await returnInvoices(kind, partnerId, q);
      if (live) setFound(res.ok ? { q, rows: res.data } : { q, rows: [], error: res.error });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [q, kind, partnerId]);
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("ابحث برقم الفاتورة أو باسم صنف عليها…")} placeholder={t("ابحث برقم الفاتورة أو باسم صنف عليها…")} />
      </div>
      {!found ? <p className="mt-3 flex items-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin" /> {t("جارٍ التحميل…")}</p>
        : found.error ? <p className="mt-3 text-sm text-bad">{t(found.error)}</p>
          : found.rows.length === 0 ? <p className="mt-3 text-sm text-muted">{t("لا توجد فواتير مطابقة. للبضاعة القديمة اختر «من غير فاتورة».")}</p> : (
            <ul className="mt-3 max-h-80 space-y-1.5 overflow-auto">{found.rows.map((m) => (
              <li key={m.id}><button type="button" disabled={busy} onClick={() => onPick(m.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line px-3 py-2.5 text-start text-sm transition hover:border-brand-500 hover:bg-brand-50">
                <b>{m.name}</b><span className="text-muted">{formatDate(m.date)}</span><span className="text-xs text-muted">{t("{0} صنف", { 0: m.items })}</span>
                {showAmount && <span className="ms-auto font-semibold"><span className="num">{money.format(m.amount_total)}</span> <span className="text-xs text-muted">{m.currency}</span></span>}
              </button></li>))}</ul>
          )}
    </div>
  );
}

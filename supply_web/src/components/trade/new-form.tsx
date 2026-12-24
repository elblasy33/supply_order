"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { createTrade } from "@/app/actions/trade";
import { lookup } from "@/app/actions/orders";
import { CameraScanner, type ScanResult } from "@/components/camera-scanner";
import { ScanInput } from "@/components/scan-input";
import { StockNote, useLineQuotes } from "@/components/line-pricing";
import { WarehouseSelect } from "@/components/warehouse-select";
import { baseUnit, matchProduct, plus, scanQuery, scanTarget } from "@/lib/scan/match";
import { parseGs1 } from "@/lib/scan/gs1";
import { unlockAudio } from "@/lib/scan/feedback";
import { PartnerPicker, ProductPicker } from "@/components/pickers";
import { badPrice, convertPrice, InsightButton, PriceNote, Switch, UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Field, money } from "@/components/ui";
import type { LookupLot, LookupPartner, LookupProduct, TradeKind, Uom, WarehouseRef } from "@/lib/types";
import { PartnerAlert, RepeatLast } from "@/components/partner-bits";
import { rowsLike, startWarehouse, type OrderStart } from "@/lib/order-start";
import { useHold } from "@/lib/hold";
import { useT } from "@/lib/i18n/client";
import { TRADE } from "./labels";

type Row = { key: string; product: LookupProduct; qty: string; price: string; disc: string; uom?: Uom; lot?: { id?: number; name: string }; priceEdited?: boolean; available?: number };

export function TradeNewForm({ kind, can, warehouses, start }: { kind: TradeKind; can: string[]; warehouses: WarehouseRef[]; start?: OrderStart }) {
  const t = useT();
  const L = TRADE[kind];
  const router = useRouter();
  const { run, busy } = useAction();
  const [partner, setPartner] = useState<LookupPartner | null>(start?.partner ?? null);
  const [warehouse, setWarehouse] = useState(startWarehouse(warehouses, start));
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [withTaxes, setWithTaxes] = useState(!!start?.template?.with_taxes && can.includes("orders.taxes"));
  const [rows, setRows] = useState<Row[]>(() => (start?.template ? rowsLike(start.template, kind) : []));
  const [intent] = useState(() => crypto.randomUUID());
  const seePrice = can.includes(kind === "sale" ? "prices.sale" : "prices.cost");
  const seeInfo = can.includes("prices.cost") || can.includes("prices.sale");

  const [camera, setCamera] = useState(false);

  type Hit = { product: LookupProduct; uom?: Uom; lot?: { id?: number; name: string } };
  /** The rows after one more unit of an item, or the next lot of it. */
  function withHit(rs: Row[], { product: p, uom = baseUnit(p), lot }: Hit): Row[] {
    // a lot fills the row of its item still without a lot; otherwise one row per item, unit and lot
    if (lot) {
      const free = rs.findIndex((r) => r.product.id === p.id && !r.lot && p.tracking !== "none");
      if (free >= 0) return rs.map((r, j) => (j === free ? { ...r, lot } : r));
    }
    const hit = scanTarget(rs, p.id, uom, (r) => (r.lot?.name ?? "") === (lot?.name ?? ""));
    if (hit.index >= 0) {
      if (lot && p.tracking === "serial") return rs;
      return rs.map((r, j) => (j === hit.index ? { ...r, qty: plus(r.qty, hit.add) } : r));
    }
    return [...rs, { key: crypto.randomUUID(), product: p, qty: "1", price: String(convertPrice(p[L.priceKey], baseUnit(p), uom)), disc: "0", uom, lot }];
  }
  const add = (hit: Hit) => setRows((rs) => withHit(rs, hit));

  useLineQuotes({
    kind, partnerId: partner?.id, warehouseId: Number(warehouse) || undefined, rows,
    apply: (quoteOf) => setRows((rs) => rs.map((r) => ({ ...r, ...quoteOf(r) }))),
  });

  // a code is an item, a packaging or a lot number; on a purchase an unknown code after a tracked item is its new lot
  const known = useRef(new Map<string, Hit>());
  async function resolve(c: string): Promise<Hit | null | { error: string }> {
    const hit = known.current.get(c);
    if (hit) return hit;
    const gs1 = parseGs1(c);
    const res = await lookup("product", scanQuery(c), L.role);
    if (!res.ok) return { error: res.error };
    const found = matchProduct(res.data as LookupProduct[], c);
    if (found) {
      const name = gs1?.serial ?? gs1?.lot;
      if (!name || found.product.tracking === "none") { known.current.set(c, found); return found; }
      const own = await lookup("lot", name);
      const lot = own.ok ? (own.data as unknown as LookupLot[]).find((l) => l.name === name && l.product.id === found.product.id) : undefined;
      if (lot) return { ...found, lot: { id: lot.id, name } };
      return kind === "purchase" ? { ...found, lot: { name } } : found;
    }
    const lots = await lookup("lot", c);
    if (!lots.ok) return { error: lots.error };
    const exact = (lots.data as unknown as LookupLot[]).filter((l) => l.name === c);
    if (exact.length === 1) {
      const pr = await lookup("product", exact[0].product.barcode || exact[0].product.code || exact[0].product.name, L.role);
      const product = pr.ok ? (pr.data as LookupProduct[]).find((p) => p.id === exact[0].product.id) : undefined;
      if (product) return { product, lot: { id: exact[0].id, name: exact[0].name } };
    }
    return null;
  }
  const rowsRef = useRef(rows);
  useEffect(() => { rowsRef.current = rows; }, [rows]);
  async function scanned(c: string): Promise<ScanResult> {
    const hit = await resolve(c);
    if (hit && "error" in hit) return { kind: "error", message: t(hit.error) };
    if (hit) {
      if (hit.lot && hit.product.tracking === "serial" && rowsRef.current.some((r) => r.product.id === hit.product.id && r.lot?.name === hit.lot!.name)) {
        return { kind: "dup", message: t("الرقم التسلسلي {0} مُسح من قبل", { 0: hit.lot.name }) };
      }
      add(hit);
      return { kind: "ok", message: `${hit.product.name}${hit.lot ? ` — ${hit.lot.name}` : ` +1 ${(hit.uom ?? baseUnit(hit.product))?.name ?? ""}`}`.trim() };
    }
    if (kind === "purchase") {
      const pending = [...rowsRef.current].reverse().find((r) => r.product.tracking !== "none" && !r.lot);
      if (pending) { setRows((rs) => rs.map((r) => (r.key === pending.key ? { ...r, lot: { name: c } } : r))); return { kind: "ok", message: t("سُجّل رقم التشغيلة الجديد — {0}", { 0: c }) }; }
    }
    return { kind: "error", message: t("لا يوجد صنف أو تشغيلة بهذا الكود: {0}", { 0: c }) };
  }
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + Number(r.qty) * Number(r.price) * (1 - Number(r.disc) / 100), 0);
  const valid = !!partner && !!warehouse && rows.length > 0 && rows.every((r) => Number(r.qty) > 0 && (!seePrice || !badPrice(r.price)));

  useHold(rows.length > 0 || !!partner || !!ref.trim() || !!note.trim());

  async function submit() {
    if (!partner) return;
    const res = await run(`trade-new-${intent}`, (k) => createTrade({
      kind, partner_id: partner.id, warehouse_id: Number(warehouse), with_taxes: withTaxes, partner_ref: ref.trim() || undefined, note: note.trim() || undefined,
      lines: rows.map((r) => ({
        product_id: r.product.id, quantity: Number(r.qty), uom_id: r.uom?.id,
        ...(r.lot?.id ? { lot_id: r.lot.id } : r.lot ? { lot_name: r.lot.name } : {}),
        ...(seePrice ? { price_unit: Number(r.price), discount: Number(r.disc) || 0 } : {}),
      })),
    }, k), { success: t("تم إنشاء الأمر كعرض سعر."), refresh: false });
    if (res.ok) router.replace(`${L.base}/${res.data.id}`);
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-5">
        <section className="card p-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <span className="label">{t(L.partner)}</span>
              {partner ? (
                <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 px-3 py-2">
                  <b>{partner.name}</b><button className="tap px-2 text-sm font-semibold text-brand-700 hover:underline" onClick={() => setPartner(null)}>{t("تغيير")}</button>
                </div>
              ) : <PartnerPicker role={L.role} onPick={setPartner} placeholder={t(L.partnerPh)} />}
            </div>
            <WarehouseSelect warehouses={warehouses} value={warehouse} onChange={setWarehouse} />
            {partner && <PartnerAlert className="md:col-span-2" partner={partner} kind={kind} total={seePrice ? total : 0} />}
            {partner && rows.length === 0 && <RepeatLast className="md:col-span-2" source="trade" kind={kind} partnerId={partner.id} onLoad={(tpl) => {
              setRows(rowsLike(tpl, kind)); if (!warehouse) setWarehouse(startWarehouse(warehouses, { kind, template: tpl })); }} />}
            <Field label={t(L.ref)}><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
            {can.includes("orders.taxes") && (
              <div className="md:col-span-2">
                <Switch checked={withTaxes} onChange={setWithTaxes} label={withTaxes ? t("الأمر بضرائب") : t("الأمر بدون ضرائب")}
                  hint={withTaxes ? t("يأخذ كل صنف الضرائب المضبوطة عليه في أودو.") : t("لن تُحسب أي ضريبة على الأمر ولا على ما يُنشأ منه.")} />
              </div>
            )}
            <Field label={t("ملاحظات")} className="md:col-span-2"><textarea className="input min-h-16" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        </section>

        <section className="card overflow-hidden">
          <div className="border-b border-line p-5">
            <h2 className="mb-3 font-extrabold">{t("الأصناف")}</h2>
            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
              <ProductPicker role={L.role} onPick={(p) => add({ product: p })} clearOnPick partnerId={partner?.id} warehouseId={Number(warehouse) || undefined} priceKey={seePrice ? L.priceKey : undefined} />
              <ScanInput label={t("مسح باركود صنف أو رقم تشغيلة")} placeholder={t("أو امسح باركود/تشغيلة ثم Enter")} onScan={scanned} />
            </div>
            <button type="button" className={clsx("btn-secondary mt-3", camera && "border-brand-500 text-brand-700")} aria-pressed={camera}
              onClick={() => { unlockAudio(); setCamera((v) => !v); }}><Camera className="size-4" /> {t("مسح بكاميرا الجوال")}</button>
            {camera && <div className="mt-3"><CameraScanner onCode={scanned} onClose={() => setCamera(false)} /></div>}
          </div>
          {rows.length === 0 ? <p className="px-6 py-10 text-center text-muted">{t("أضف أصنافاً بالبحث.")}</p> : (
            <div className="overflow-x-auto"><table className="stack w-full min-w-[44rem]">
              <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th w-28">{t("الكمية")}</th><th className="th w-40">{t("الوحدة")}</th>
                {seePrice && <><th className="th w-32">{t("السعر")}</th><th className="th w-24">{t("خصم %")}</th></>}<th className="th w-20" /></tr></thead>
              <tbody className="divide-y divide-line">{rows.map((r, i) => (
                <tr key={r.key}>
                  <td className="td min-w-48 font-bold">{r.product.name}{r.product.code && !r.product.name.includes(r.product.code) && <div className="num text-xs font-normal text-muted">{r.product.code}</div>}
                    {r.lot && <div className="text-xs font-normal text-muted">{r.lot.id ? t("تشغيلة") : t("تشغيلة جديدة")} <span className="num font-semibold text-ink">{r.lot.name}</span></div>}
                    {!r.lot && r.product.tracking !== "none" && <div className="text-xs font-normal text-amber-700">{t("صنف بتتبع: امسح رقم التشغيلة لتحديدها (اختياري)")}</div>}
                    {kind === "sale" && <StockNote row={r} rows={rows} />}</td>
                  <td className="td" data-l={t("الكمية")}><input aria-label={t("الكمية")} className="input num" type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                  <td className="td" data-l={t("الوحدة")}><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id}
                    onChange={(u) => setRow(i, { uom: u, price: String(convertPrice(Number(r.price), r.uom, u)) })} /></td>
                  {seePrice && <>
                    <td className="td" data-l={t("السعر")}><input aria-label={t("السعر")} className="input num" type="number" min={0} step="any" value={r.price} onChange={(e) => setRow(i, { price: e.target.value, priceEdited: true })} /><PriceNote price={r.price} /></td>
                    <td className="td" data-l={t("خصم %")}><input aria-label={t("خصم %")} className="input num" type="number" min={0} max={100} step="any" value={r.disc} onChange={(e) => setRow(i, { disc: e.target.value, priceEdited: true })} /></td>
                  </>}
                  <td className="td"><div className="flex items-center gap-0.5">
                    {seeInfo && <InsightButton compact productId={r.product.id} partnerId={partner?.id} />}
                    <button className="btn-ghost px-2 hover:text-bad" aria-label={t("حذف")} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
                  </div></td>
                </tr>))}</tbody></table></div>
          )}
        </section>
      </div>
      <aside>
        <div className="card sticky top-6 p-5">
          <h2 className="mb-3 font-extrabold">{t("الملخص")}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{t("عدد الأصناف")}</dt><dd className="num font-semibold">{rows.length}</dd></div>
            {seePrice && <div className="flex justify-between"><dt className="text-muted">{t("إجمالي تقريبي (قبل الضريبة)")}</dt><dd className="num text-lg font-extrabold">{money.format(total)}</dd></div>}
            <div className="flex justify-between"><dt className="text-muted">{t("الضرائب")}</dt><dd className="font-semibold">{withTaxes ? t("بضرائب") : t("بدون ضرائب")}</dd></div>
          </dl>
          <button className="btn-primary mt-5 w-full py-2.5" disabled={!valid || busy} onClick={submit}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("إنشاء عرض السعر")}
          </button>
          <p className="mt-2 text-xs text-muted">{t("بعد الإنشاء أكّد الأمر: ينشئ أودو التسليم/الاستلام، وتُنشأ الفاتورة حسب سياسة الفوترة للصنف.")}</p>
        </div>
      </aside>
    </div>
  );
}

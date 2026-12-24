"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Camera, Loader2, Trash2, Truck, ShoppingCart } from "lucide-react";
import { createOrder, lookup } from "@/app/actions/orders";
import { CameraScanner, type ScanResult } from "@/components/camera-scanner";
import { PartnerPicker, ProductPicker } from "@/components/pickers";
import { useAction } from "@/components/use-action";
import { unlockAudio } from "@/lib/scan/feedback";
import { ScanInput } from "@/components/scan-input";
import { StockNote, useLineQuotes } from "@/components/line-pricing";
import { WarehouseSelect } from "@/components/warehouse-select";
import { baseUnit, matchProduct, plus, scanQuery, scanTarget } from "@/lib/scan/match";
import { Field } from "@/components/ui";
import { badPrice, convertPrice, InsightButton, PriceNote, Switch, UnitSelect } from "@/components/order-bits";
import type { LookupPartner, LookupProduct, Uom, WarehouseRef } from "@/lib/types";
import { PartnerAlert, RepeatLast } from "@/components/partner-bits";
import { rowsLike, startWarehouse, type OrderStart } from "@/lib/order-start";
import { useHold } from "@/lib/hold";
import { useT } from "@/lib/i18n/client";

type Row = { key: string; product: LookupProduct; qty: string; price: string; disc: string; note: string; uom?: Uom; priceEdited?: boolean; available?: number };

export function NewOrderForm({ can, warehouses, start }: { can: string[]; warehouses: WarehouseRef[]; start?: OrderStart }) {
  const t = useT();
  const router = useRouter();
  const { run, busy } = useAction();
  const [type, setType] = useState<"sale" | "purchase">(start?.kind ?? "sale");
  const [partner, setPartner] = useState<LookupPartner | null>(start?.partner ?? null);
  const [warehouse, setWarehouse] = useState(startWarehouse(warehouses, start));
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<Row[]>(() => (start?.template ? rowsLike(start.template, start.kind).map((r) => ({ ...r, note: "" })) : []));
  const [camera, setCamera] = useState(false);
  const [withTaxes, setWithTaxes] = useState(!!start?.template?.with_taxes && can.includes("orders.taxes"));
  const seePrice = can.includes(type === "sale" ? "prices.sale" : "prices.cost");
  const seeInfo = can.includes("prices.cost") || can.includes("prices.sale");

  const listPrice = (p: LookupProduct, k: "sale" | "purchase", unit = baseUnit(p)) => String(convertPrice(k === "sale" ? p.sale_price : p.cost, baseUnit(p), unit));

  function add(p: LookupProduct, uom = baseUnit(p)) {
    setRows((rs) => {
      const hit = scanTarget(rs, p.id, uom);
      if (hit.index >= 0) return rs.map((r, j) => (j === hit.index ? { ...r, qty: plus(r.qty, hit.add) } : r));
      return [...rs, { key: crypto.randomUUID(), product: p, qty: "1", price: listPrice(p, type, uom), disc: "0", note: "", uom }];
    });
  }

  function changeType(k: "sale" | "purchase") {
    if (k === type) return;
    setType(k);
    setPartner(null); // a customer is not a vendor
    setRows((rs) => rs.map((r) => ({ ...r, price: listPrice(r.product, k, r.uom), disc: "0", priceEdited: false })));
  }

  useLineQuotes({
    kind: type, partnerId: partner?.id, warehouseId: Number(warehouse) || undefined, rows,
    apply: (quoteOf) => setRows((rs) => rs.map((r) => ({ ...r, ...quoteOf(r) }))),
  });

  // code → item, remembered so that scanning the same item again needs no server round trip
  const known = useRef(new Map<string, { product: LookupProduct; uom?: Uom }>());
  async function scanned(c: string): Promise<ScanResult> {
    let hit = known.current.get(`${type}:${c}`);
    if (!hit) {
      const res = await lookup("product", scanQuery(c), type === "purchase" ? "vendor" : "customer");
      if (!res.ok) return { kind: "error", message: t(res.error) };
      const found = matchProduct(res.data as LookupProduct[], c);
      if (!found) return { kind: "error", message: t("لا يوجد صنف بهذا الباركود: {0}", { 0: c }) };
      hit = found;
      known.current.set(`${type}:${c}`, hit);
    }
    add(hit.product, hit.uom);
    return { kind: "ok", message: `${hit.product.name} +1 ${hit.uom?.name ?? ""}`.trim() };
  }

  const total = rows.reduce((s, r) => s + Number(r.qty) * Number(r.price) * (1 - Number(r.disc) / 100), 0);
  const valid = !!partner && !!warehouse && rows.length > 0 && rows.every((r) => Number(r.qty) > 0 && (!seePrice || !badPrice(r.price)));
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  function changeUnit(i: number, unit: Uom) {
    const r = rows[i];
    setRow(i, { uom: unit, price: String(convertPrice(Number(r.price), r.uom, unit)) });
  }

  useHold(rows.length > 0 || !!partner || !!ref.trim() || !!note.trim());

  async function submit() {
    if (!partner) return;
    const res = await run("create-order", (k) => createOrder({
      key: k, partner_id: partner.id, order_type: type, warehouse_id: Number(warehouse), supply_ref: ref.trim() || undefined, note: note.trim() || undefined,
      with_taxes: withTaxes,
      lines: rows.map((r) => ({
        product_id: r.product.id, qty_requested: Number(r.qty), uom_id: r.uom?.id,
        price_unit: seePrice ? Number(r.price) : undefined, discount: seePrice ? Number(r.disc) || 0 : undefined, note: r.note.trim() || undefined,
      })),
    }), { success: t("تم إنشاء الأمر كمسودة."), refresh: false });
    if (res.ok) router.replace(`/orders/${res.data.id}`);
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-5">
        <section className="card p-5">
          <h2 className="mb-4 font-extrabold">{t("بيانات الأمر")}</h2>
          <div className="mb-4 grid grid-cols-2 gap-3" role="radiogroup" aria-label={t("نوع الأمر")}>
            {([["sale", t("توريد لعميل"), <Truck key="a" className="size-5" />], ["purchase", t("شراء من مورد"), <ShoppingCart key="b" className="size-5" />]] as const).map(([v, t, icon]) => (
              <button key={v} type="button" role="radio" aria-checked={type === v} onClick={() => changeType(v)}
                className={clsx("flex items-center justify-center gap-2 rounded-xl border-2 px-4 py-3 font-bold transition",
                  type === v ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line hover:border-brand-200")}>
                {icon} {t}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <span className="label">{type === "sale" ? t("العميل") : t("المورد")}</span>
              {partner ? (
                <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 px-3 py-2">
                  <b>{partner.name}</b><button className="tap px-2 text-sm font-semibold text-brand-700 hover:underline" onClick={() => setPartner(null)}>{t("تغيير")}</button>
                </div>
              ) : <PartnerPicker key={type} role={type === "sale" ? "customer" : "vendor"} onPick={setPartner} placeholder={type === "sale" ? t("ابحث عن عميل…") : t("ابحث عن مورد…")} />}
            </div>
            <WarehouseSelect warehouses={warehouses} value={warehouse} onChange={setWarehouse} />
            {partner && <PartnerAlert className="md:col-span-2" partner={partner} kind={type} total={seePrice ? total : 0} />}
            {partner && rows.length === 0 && <RepeatLast className="md:col-span-2" source="supply" kind={type} partnerId={partner.id} onLoad={(tpl) => {
              setRows(rowsLike(tpl, type).map((r) => ({ ...r, note: "" }))); if (!warehouse) setWarehouse(startWarehouse(warehouses, { kind: type, template: tpl })); }} />}
            <Field label={<>{t("رقم أمر التوريد (كما يعرفه")} {type === "sale" ? t("العميل") : t("المورد")})</>}>
              <input className="input num" value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("مثال: 11100")} /></Field>
            {can.includes("orders.taxes") && (
              <div className="md:col-span-2">
                <Switch checked={withTaxes} onChange={setWithTaxes} label={withTaxes ? t("الأمر بضرائب") : t("الأمر بدون ضرائب")}
                  hint={withTaxes ? t("يأخذ كل صنف الضرائب المضبوطة عليه في أودو.") : t("لن تُحسب أي ضريبة على الأمر ولا على ما يُنشأ منه.")} />
              </div>
            )}
            <Field label={t("ملاحظات")} className="md:col-span-2">
              <textarea className="input min-h-20" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        </section>

        <section className="card overflow-hidden">
          <div className="space-y-3 border-b border-line p-5">
            <h2 className="font-extrabold">{t("الأصناف")}</h2>
            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
              <ProductPicker role={type === "purchase" ? "vendor" : "customer"} onPick={(p) => add(p)} clearOnPick partnerId={partner?.id} warehouseId={Number(warehouse) || undefined} priceKey={seePrice ? (type === "sale" ? "sale_price" : "cost") : undefined} />
              <ScanInput label={t("مسح باركود صنف")} placeholder={t("أو امسح باركود ثم Enter")} onScan={scanned} />
            </div>
            <button type="button" className={clsx("btn-secondary", camera && "border-brand-500 text-brand-700")} aria-pressed={camera}
              onClick={() => { unlockAudio(); setCamera((v) => !v); }}><Camera className="size-4" /> {t("مسح بكاميرا الجوال")}</button>
            {camera && <CameraScanner onCode={scanned} onClose={() => setCamera(false)} />}
          </div>
          {rows.length === 0 ? <p className="px-6 py-12 text-center text-muted">{t("أضف أصنافاً بالبحث أو بمسح الباركود.")}</p> : (
            <div className="overflow-x-auto">
              <table className="stack w-full min-w-[46rem]">
                <thead className="bg-canvas/60"><tr><th className="th w-10">#</th><th className="th">{t("الصنف")}</th><th className="th w-28">{t("الكمية")}</th><th className="th w-36">{t("الوحدة")}</th>
                  {seePrice && <><th className="th w-32">{t("السعر")}</th><th className="th w-24">{t("خصم %")}</th></>}<th className="th w-20" /></tr></thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r, i) => (
                    <tr key={r.key}>
                      <td className="td num text-muted max-md:hidden">{i + 1}</td>
                      <td className="td min-w-48 font-bold">{r.product.name}{r.product.code && !r.product.name.includes(r.product.code) && <div className="num text-xs font-normal text-muted">{r.product.code}</div>}{type === "sale" && <StockNote row={r} rows={rows} />}
                        <input aria-label={t("ملاحظة")} placeholder={t("ملاحظة")} className="input mt-1.5 py-1 text-xs font-normal" value={r.note} onChange={(e) => setRow(i, { note: e.target.value })} /></td>
                      <td className="td" data-l={t("الكمية")}><input aria-label={t("الكمية")} className="input num" type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                      <td className="td" data-l={t("الوحدة")}><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id} onChange={(u) => changeUnit(i, u)} /></td>
                      {seePrice && <>
                        <td className="td" data-l={t("السعر")}><input aria-label={t("السعر")} className="input num" type="number" min={0} step="any" value={r.price} onChange={(e) => setRow(i, { price: e.target.value, priceEdited: true })} /><PriceNote price={r.price} /></td>
                        <td className="td" data-l={t("خصم %")}><input aria-label={t("خصم %")} className="input num" type="number" min={0} max={100} step="any" value={r.disc} onChange={(e) => setRow(i, { disc: e.target.value, priceEdited: true })} /></td>
                      </>}
                      <td className="td"><div className="flex items-center gap-0.5">
                        {seeInfo && <InsightButton compact productId={r.product.id} partnerId={partner?.id} />}
                        <button className="btn-ghost px-2 hover:text-bad" aria-label={t("حذف")} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <aside>
        <div className="card sticky top-6 p-5">
          <h2 className="mb-3 font-extrabold">{t("الملخص")}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{t("عدد الأصناف")}</dt><dd className="num font-semibold">{rows.length}</dd></div>
            {seePrice && <div className="flex justify-between"><dt className="text-muted">{t("إجمالي تقريبي (قبل الضريبة)")}</dt><dd className="num text-lg font-extrabold">{total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>}
            <div className="flex justify-between"><dt className="text-muted">{t("الضرائب")}</dt><dd className="font-semibold">{withTaxes ? t("بضرائب") : t("بدون ضرائب")}</dd></div>
          </dl>
          <button className="btn-primary mt-5 w-full py-2.5" disabled={!valid || busy} onClick={submit}>
            {busy && <Loader2 className="size-4 animate-spin" />}  {t("إنشاء الأمر (مسودة)")}
          </button>
          {!valid && <p className="mt-2 text-xs text-muted">{t("اختر")} {type === "sale" ? t("العميل") : t("المورد")}  {t("والمخزن، وأضف صنفاً واحداً على الأقل.")}</p>}
        </div>
      </aside>
    </div>
  );
}

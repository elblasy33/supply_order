"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Barcode, Camera, Loader2, Trash2 } from "lucide-react";
import { saveAdvance } from "@/app/actions/advance";
import { lookup } from "@/app/actions/orders";
import { CameraScanner, type ScanResult } from "@/components/camera-scanner";
import { useToast } from "@/components/toast";
import { unlockAudio } from "@/lib/scan/feedback";
import { PartnerPicker, ProductPicker } from "@/components/pickers";
import { convertPrice, InsightButton, Switch, UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Field, money } from "@/components/ui";
import type { AdvanceDoc, AdvanceKind, AdvanceOptions, LookupProduct, Product, Uom } from "@/lib/types";
import { useT } from "@/lib/i18n/client";
import { ADVANCE } from "./labels";

type Row = { key: string; id?: number; product: Product; qty: string; price: string; disc: string; uom?: Uom };
const unitOf = (p: Product, id?: number) => p.uoms?.find((u) => u.id === (id ?? p.uom_id)) ?? p.uoms?.[0];

/** New pre-delivery / pre-receipt, or the edition of a draft (`doc`). */
export function AdvanceForm({ kind, can, options, today, doc, onClose }: {
  kind: AdvanceKind; can: string[]; options: AdvanceOptions; today: string; doc?: AdvanceDoc; onClose?: () => void;
}) {
  const t = useT();
  const L = ADVANCE[kind];
  const router = useRouter();
  const { run, busy } = useAction();
  const { push } = useToast();
  const [intent] = useState(() => crypto.randomUUID());
  const [partner, setPartner] = useState<{ id: number; name: string } | null>(doc?.partner ?? null);
  // several warehouses: ask, a wrong default would move the wrong stock
  const [warehouse, setWarehouse] = useState(String(doc?.warehouse.id ?? (options.warehouses.length === 1 ? options.warehouses[0].id : "")));
  const [date, setDate] = useState(doc?.date ?? today);
  const [note, setNote] = useState(doc?.note ?? "");
  const [withTaxes, setWithTaxes] = useState(doc?.with_taxes ?? false);
  const [payNow, setPayNow] = useState(doc?.payment_mode === "immediate");
  const [journal, setJournal] = useState(String(doc?.payment_journal?.id ?? options.default_journal_id ?? ""));
  const [amount, setAmount] = useState(doc?.payment_amount ? String(doc.payment_amount) : "");
  const [promos, setPromos] = useState(doc?.apply_promotions ?? true);
  const [codes, setCodes] = useState(doc?.coupon_codes ?? "");
  const [rows, setRows] = useState<Row[]>(() => (doc?.lines ?? []).map((l) => ({
    key: String(l.id), id: l.id, product: l.product, qty: String(l.quantity), price: String(l.price_unit), disc: String(l.discount), uom: unitOf(l.product, l.uom_id),
  })));
  const [code, setCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [camera, setCamera] = useState(false);
  const known = useRef(new Map<string, LookupProduct>());
  const seePrice = can.includes(kind === "delivery" ? "prices.sale" : "prices.cost");
  const seeInfo = can.includes("prices.cost") || can.includes("prices.sale");

  function add(p: LookupProduct) {
    setRows((rs) => rs.some((r) => r.product.id === p.id)
      ? rs.map((r) => (r.product.id === p.id ? { ...r, qty: String(Number(r.qty) + 1) } : r))
      : [...rs, { key: `n${p.id}`, product: p, qty: "1", price: String(p[L.priceKey]), disc: "0", uom: unitOf(p) }]);
  }
  async function scanned(c: string): Promise<ScanResult> {
    let p = known.current.get(c);
    if (!p) {
      const res = await lookup("product", c, L.role);
      if (!res.ok) return { kind: "error", message: t(res.error) };
      const found = (res.data as LookupProduct[]).filter((x) => x.barcode === c || x.code === c);
      if (found.length !== 1) return { kind: "error", message: t(`لا يوجد صنف بهذا الكود: ${c}`) };
      p = found[0];
      known.current.set(c, p);
    }
    add(p);
    return { kind: "ok", message: `${p.name} +1` };
  }
  async function scanCode() {
    const c = code.trim();
    if (!c || scanning) return;
    setScanning(true);
    const r = await scanned(c);
    setScanning(false);
    setCode("");
    if (r.kind === "error") push("error", r.message);
  }

  const setRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + Number(r.qty) * Number(r.price) * (1 - Number(r.disc) / 100), 0);
  const valid = !!partner && !!warehouse && !!date && rows.length > 0 && rows.every((r) => Number(r.qty) > 0) && (!payNow || !!journal);

  async function submit() {
    if (!partner) return;
    const res = await run(`advance-save-${doc?.id ?? intent}`, (k) => saveAdvance({
      kind, id: doc?.id, with_taxes: withTaxes,
      values: {
        partner_id: partner.id, warehouse_id: Number(warehouse), date, note: note.trim() || undefined,
        payment_mode: payNow ? "immediate" : "deferred",
        ...(payNow ? { payment_journal_id: Number(journal), ...(seePrice ? { payment_amount: Number(amount) || 0 } : {}) } : {}),
        ...(kind === "delivery" ? { apply_promotions: promos, coupon_codes: codes.trim() || undefined } : {}),
      },
      lines: rows.map((r) => ({
        id: r.id, product_id: r.product.id, quantity: Number(r.qty), uom_id: r.uom?.id,
        ...(seePrice ? { price_unit: Number(r.price), discount: Number(r.disc) || 0 } : {}),
      })),
    }, k), { success: t("حُفظت المسودة."), refresh: !!doc });
    if (!res.ok) return;
    if (doc) onClose?.();
    else router.push(`${L.base}/${res.data.id}`);
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_22rem]">
      <div className="min-w-0 space-y-5">
        <section className="card p-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <span className="label">{t(L.partner)}</span>
              {partner ? (
                <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 px-3 py-2">
                  <b>{partner.name}</b><button type="button" className="tap px-2 text-sm font-semibold text-brand-700 hover:underline" onClick={() => setPartner(null)}>{t("تغيير")}</button>
                </div>
              ) : <PartnerPicker role={L.role} onPick={setPartner} placeholder={t(L.partnerPh)} />}
            </div>
            <Field label={t("المخزن")}>
              <select aria-label={t("المخزن")} className="input" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
                <option value="">{t("اختر المخزن…")}</option>
                {options.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label={t("التاريخ")}><input className="input num" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            {can.includes("orders.taxes") && (
              <div className="self-end"><Switch checked={withTaxes} onChange={setWithTaxes} label={withTaxes ? t("بضرائب") : t("بدون ضرائب")} /></div>
            )}
            <Field label={t("ملاحظات")} className="md:col-span-2"><textarea className="input min-h-16" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        </section>

        <section className="card">
          <div className="border-b border-line p-5">
            <h2 className="mb-3 font-extrabold">{t("الأصناف")}</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <ProductPicker role={L.role} onPick={add} clearOnPick />
              <div className="relative">
                <Barcode className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                <input dir="ltr" className="input ps-9 font-mono" placeholder={t("أو امسح الباركود ثم Enter")} value={code} disabled={scanning}
                  aria-label={t("مسح باركود صنف")} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); scanCode(); } }} />
                {scanning && <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin" />}
              </div>
            </div>
            <button type="button" className={clsx("btn-secondary mt-3", camera && "border-brand-500 text-brand-700")} aria-pressed={camera}
              onClick={() => { unlockAudio(); setCamera((v) => !v); }}><Camera className="size-4" /> {t("مسح بكاميرا الجوال")}</button>
            {camera && <div className="mt-3"><CameraScanner onCode={scanned} onClose={() => setCamera(false)} /></div>}
          </div>
          {rows.length === 0 ? <p className="px-6 py-10 text-center text-muted">{t("أضف أصنافاً بالبحث.")}</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[44rem]">
              <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th w-28">{t("الكمية")}</th><th className="th w-40">{t("الوحدة")}</th>
                {seePrice && <><th className="th w-32">{t("السعر")}</th><th className="th w-24">{t("خصم %")}</th></>}<th className="th w-20" /></tr></thead>
              <tbody className="divide-y divide-line">{rows.map((r) => (
                <tr key={r.key}>
                  <td className="td font-bold">{r.product.name}<div className="num text-xs font-normal text-muted">{r.product.code}</div></td>
                  <td className="td"><input aria-label={t("الكمية")} className="input num" type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(r.key, { qty: e.target.value })} /></td>
                  <td className="td"><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id}
                    onChange={(u) => setRow(r.key, { uom: u, price: String(convertPrice(Number(r.price), r.uom, u)) })} /></td>
                  {seePrice && <>
                    <td className="td"><input aria-label={t("السعر")} className="input num" type="number" min={0} step="any" value={r.price} onChange={(e) => setRow(r.key, { price: e.target.value })} /></td>
                    <td className="td"><input aria-label={t("خصم %")} className="input num" type="number" min={0} max={100} step="any" value={r.disc} onChange={(e) => setRow(r.key, { disc: e.target.value })} /></td>
                  </>}
                  <td className="td"><div className="flex items-center gap-0.5">
                    {seeInfo && <InsightButton compact productId={r.product.id} partnerId={partner?.id} />}
                    <button type="button" className="btn-ghost px-2 hover:text-bad" aria-label={t("حذف")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 className="size-4" /></button>
                  </div></td>
                </tr>))}</tbody></table></div>
          )}
        </section>
      </div>

      <aside className="space-y-5">
        <section className="card space-y-4 p-5">
          <h2 className="font-extrabold">{t("الدفع")}</h2>
          <Switch checked={payNow} onChange={setPayNow} label={payNow ? t("دفع فوري") : t("آجل")}
            hint={payNow ? t("تُسجَّل الدفعة على الفاتورة عند الاعتماد.") : t("تبقى الفاتورة غير مدفوعة.")} />
          {payNow && <>
            <Field label={t("الخزينة / البنك")}>
              <select aria-label={t("الخزينة / البنك")} className="input" value={journal} onChange={(e) => setJournal(e.target.value)}>
                <option value="">{t("اختر…")}</option>
                {options.journals.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
              </select>
            </Field>
            {seePrice && <Field label={t("المبلغ (اتركه فارغاً لدفع الفاتورة كاملة)")}>
              <input className="input num" type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
          </>}
          {options.promotions && <>
            <Switch checked={promos} onChange={setPromos} label={t("تطبيق العروض التلقائية")} />
            <Field label={t("أكواد خصم أو بطاقات هدايا (بفاصلة بينها)")}><input dir="ltr" className="input" value={codes} onChange={(e) => setCodes(e.target.value)} /></Field>
          </>}
        </section>
        <section className="card p-5">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{t("عدد الأصناف")}</dt><dd className="num font-semibold">{rows.length}</dd></div>
            {seePrice && <div className="flex justify-between"><dt className="text-muted">{t("إجمالي تقريبي (قبل الضريبة)")}</dt><dd className="num text-lg font-extrabold">{money.format(total)}</dd></div>}
          </dl>
          <button type="button" className="btn-primary mt-5 w-full py-2.5" disabled={!valid || busy} onClick={submit}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("حفظ كمسودة")}
          </button>
          {onClose && <button type="button" className="btn-secondary mt-2 w-full" disabled={busy} onClick={onClose}>{t("تراجع")}</button>}
          <p className="mt-2 text-xs text-muted">{t("لا يُنشأ أمر أو فاتورة قبل الاعتماد.")}</p>
        </section>
      </aside>
    </div>
  );
}

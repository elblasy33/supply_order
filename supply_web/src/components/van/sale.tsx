"use client";

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Camera, Minus, Plus, Search, Trash2, TriangleAlert } from "lucide-react";
import { CameraScanner, type ScanResult } from "@/components/camera-scanner";
import { ScanInput } from "@/components/scan-input";
import { useToast } from "@/components/toast";
import { Badge, Num } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { enqueue } from "@/lib/offline/outbox";
import { kvDelete, kvGet, kvSet } from "@/lib/offline/store";
import { baseUnit, matchProduct, plus, scanTarget } from "@/lib/scan/match";
import { lineTotal, priceOf, saleTotal, type SaleLine, type VanCustomer, type VanPack, type VanProduct } from "@/lib/van";
import type { Uom } from "@/lib/types";
import { Owes, StepHeader } from "./bits";
import { saveReceipt } from "./receipt";

type Row = { product: VanProduct; uom: Uom; qty: string; price: string; discount: string; typed?: boolean };
type Draft = { rows: { id: number; uom: number; qty: string; price: string; discount: string; typed?: boolean }[]; note: string };
const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));

export function SaleScreen({ pack, customer }: { pack: VanPack; customer: VanCustomer }) {
  const t = useT();
  const { push } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [q, setQ] = useState("");
  const [camera, setCamera] = useState(false);
  const [note, setNote] = useState("");
  const [how, setHow] = useState<"" | "full" | "later" | "part">("");
  const [part, setPart] = useState("");
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const draftKey = `cart:${customer.id}`;

  const newRow = (product: VanProduct, uom = baseUnit(product)!, qty = "1"): Row => ({ product, uom, qty, price: String(priceOf(pack, product, uom, customer)), discount: "0" });

  // an unfinished sale is still there after a call, a reload or a dead battery
  useEffect(() => {
    let live = true;
    kvGet<Draft>(draftKey).then((d) => {
      if (!live) return;
      if (d) {
        setNote(d.note);
        setRows(d.rows.flatMap((r) => {
          const product = pack.products.find((p) => p.id === r.id), uom = product?.uoms?.find((u) => u.id === r.uom);
          return product && uom ? [{ ...newRow(product, uom, r.qty), ...(r.typed && pack.may_price ? { price: r.price, discount: r.discount, typed: true } : {}) }] : [];
        }));
      }
      setLoaded(true);
    }).catch(() => setLoaded(true));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    if (!loaded || saving) return;
    const draft: Draft = { note, rows: rows.map((r) => ({ id: r.product.id, uom: r.uom.id, qty: r.qty, price: r.price, discount: r.discount, typed: r.typed })) };
    void (rows.length || note ? kvSet(draftKey, draft) : kvDelete(draftKey)).catch(() => {});
  }, [loaded, saving, rows, note, draftKey]);

  const deferred = useDeferredValue(q.trim().toLowerCase());
  const found = useMemo(() => {
    if (!deferred) return [];
    const words = deferred.split(/\s+/);
    return pack.products.filter((p) => { const text = `${p.name} ${p.code} ${p.barcode}`.toLowerCase(); return words.every((w) => text.includes(w)); })
      .sort((a, b) => Number(b.free > 0) - Number(a.free > 0)).slice(0, 25);
  }, [deferred, pack.products]);

  function add(product: VanProduct, uom = baseUnit(product)!) {
    setRows((rs) => {
      const { index, add: n } = scanTarget(rs, product.id, uom);
      return index < 0 ? [...rs, newRow(product, uom)] : rs.map((r, i) => (i === index ? { ...r, qty: plus(r.qty, n) } : r));
    });
  }
  function scan(code: string): ScanResult {
    const hit = matchProduct(pack.products, code);
    if (!hit) return { kind: "error", message: t("لا يوجد صنف بهذا الباركود: {0}", { 0: code }) };
    add(hit.product, hit.uom);
    const held = hit.product.free > 0;
    return { kind: held ? "ok" : "warn", message: `${hit.product.name}${held ? "" : ` — ${t("غير مسجَّل في رصيد السيارة")}`}` };
  }
  const patch = (i: number, f: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...f } : r)));

  const lines: SaleLine[] = rows.filter((r) => num(r.qty) > 0).map((r) => ({
    product_id: r.product.id, name: r.product.name, uom_id: r.uom.id, uom: r.uom.name, ratio: r.uom.ratio,
    quantity: num(r.qty), price_unit: num(r.price), discount: Math.min(100, Math.max(0, num(r.discount))),
  }));
  const total = saleTotal(lines);
  const paid = how === "full" ? total : how === "part" ? num(part) : 0;
  const partBad = how === "part" && (paid <= 0 || paid > total);
  const wanted = new Map<number, number>();
  for (const l of lines) wanted.set(l.product_id, (wanted.get(l.product_id) ?? 0) + l.quantity * l.ratio);
  const free = lines.some((l) => l.price_unit === 0);
  const after = customer.balance + total - paid;

  async function save() {
    setSaving(true);
    try {
      const payload = { partner_id: customer.id, partner: customer.name, lines, paid, total, note: note.trim() || undefined };
      const entry = await enqueue("sale", `${customer.name} · ${total.toFixed(2)}`, payload);
      await saveReceipt(entry, customer, pack, after);
      await kvDelete(draftKey);
      window.location.replace(`#receipt/${entry.key}`);
    } catch {
      setSaving(false);
      push("error", t("تعذّر الحفظ على هذا الجهاز. تأكد من وجود مساحة خالية ثم أعد المحاولة."));
    }
  }

  return (
    <div className="mx-auto max-w-3xl pb-4">
      <StepHeader title={customer.name} sub={<Owes c={customer} />} />
      <section className="card mb-3 p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1"><ScanInput onScan={scan} label={t("امسح باركود الصنف")} placeholder={t("امسح باركود الصنف")} /></div>
          <button className={clsx("btn-secondary min-h-10", camera && "border-brand-500 text-brand-700")} aria-pressed={camera} aria-label={t("كاميرا الجوال")} onClick={() => setCamera((v) => !v)}><Camera className="size-5" /></button>
        </div>
        {camera && <div className="mb-3"><CameraScanner onCode={scan} onClose={() => setCamera(false)} /></div>}
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input type="search" className="input min-h-11 ps-9" aria-label={t("ابحث عن صنف")} placeholder={t("ابحث عن صنف بالاسم أو الكود…")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {deferred && (
          <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto" aria-label={t("نتائج البحث")}>
            {found.length === 0 && <li className="py-3 text-center text-sm text-muted">{t("لا نتائج")}</li>}
            {found.map((p) => (
              <li key={p.id}><button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 px-1 py-2 text-start hover:bg-canvas" onClick={() => { add(p); setQ(""); }}>
                <span className="min-w-0"><b className="block text-sm">{p.name}</b><span className={clsx("text-xs", p.free > 0 ? "text-ok" : "text-muted")}>{t("في السيارة")} <Num v={p.free} /> {p.uom}</span></span>
                <b className="shrink-0 text-sm"><Num v={priceOf(pack, p, baseUnit(p), customer)} dec /></b></button></li>
            ))}
          </ul>
        )}
      </section>

      {rows.length > 0 && (
        <ul className="mb-3 space-y-2" aria-label={t("أصناف البيع")}>
          {rows.map((r, i) => {
            const over = (wanted.get(r.product.id) ?? 0) > r.product.free + 1e-6;
            return (
              <li key={`${r.product.id}-${r.uom.id}`} className="card p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><b className="text-sm">{r.product.name}</b>
                    <p className="text-xs text-muted">{t("في السيارة")} <Num v={r.product.free} /> {r.product.uom}</p></div>
                  <button type="button" className="btn-ghost size-10 shrink-0 px-0 hover:text-bad" aria-label={t("حذف {0}", { 0: r.product.name })} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <button type="button" className="btn-secondary size-11 px-0" aria-label={t("إنقاص")} onClick={() => patch(i, { qty: String(Math.max(0, num(r.qty) - 1)) })}><Minus className="size-4" /></button>
                    <input aria-label={t("الكمية")} className="input num min-h-11 w-20 text-center text-base font-bold" inputMode="decimal" type="number" min={0} step="any" value={r.qty} onChange={(e) => patch(i, { qty: e.target.value })} />
                    <button type="button" className="btn-secondary size-11 px-0" aria-label={t("زيادة")} onClick={() => patch(i, { qty: plus(r.qty, 1) })}><Plus className="size-4" /></button>
                  </div>
                  {(r.product.uoms?.length ?? 0) > 1 ? (
                    <select aria-label={t("الوحدة")} className="input min-h-11 w-auto" value={r.uom.id} onChange={(e) => { const uom = r.product.uoms!.find((u) => u.id === Number(e.target.value))!; patch(i, { uom, price: String(priceOf(pack, r.product, uom, customer)), typed: false }); }}>
                      {r.product.uoms!.filter((u) => u.id === r.uom.id || !rows.some((x) => x.product.id === r.product.id && x.uom.id === u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  ) : <span className="text-sm text-muted">{r.uom.name}</span>}
                  {pack.may_price ? <>
                    <label className="flex items-center gap-1 text-xs text-muted">{t("السعر")} <input aria-label={t("السعر")} className="input num min-h-11 w-24 text-center" inputMode="decimal" type="number" min={0} step="any" value={r.price} onChange={(e) => patch(i, { price: e.target.value, typed: true })} /></label>
                    <label className="flex items-center gap-1 text-xs text-muted">{t("خصم %")} <input aria-label={t("خصم %")} className="input num min-h-11 w-16 text-center" inputMode="decimal" type="number" min={0} max={100} step="any" value={r.discount} onChange={(e) => patch(i, { discount: e.target.value, typed: true })} /></label>
                  </> : <span className="text-sm text-muted">× <Num v={num(r.price)} dec /></span>}
                  <b className="ms-auto"><Num v={lineTotal({ quantity: num(r.qty), price_unit: num(r.price), discount: num(r.discount) })} dec /></b>
                </div>
                {over && <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-warn"><TriangleAlert className="size-4 shrink-0" /> {t("أكثر من المسجَّل في السيارة. إن كانت البضاعة معك فعلاً فأكمل.")}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length === 0 && <p className="py-8 text-center text-sm text-muted">{t("امسح أو ابحث لتضيف أول صنف.")}</p>}

      <section className="card p-4">
        <p className="flex items-baseline justify-between"><span className="font-bold">{t("الإجمالي")}</span><span className="text-2xl font-black"><Num v={total} dec /> <span className="text-sm font-semibold text-muted">{pack.currency}</span></span></p>
        {free && <p className="mt-2"><Badge tone="amber"><TriangleAlert className="size-3" /> {t("يوجد صنف سعره صفر")}</Badge></p>}
        <fieldset className="mt-3" disabled={lines.length === 0}>
          <legend className="label">{t("ماذا استلمت من العميل؟")}</legend>
          <div className="grid grid-cols-3 gap-2">
            {([["full", "كل المبلغ"], ["part", "جزء منه"], ["later", "آجل"]] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={how === k} className={clsx("min-h-11 rounded-xl border-2 text-sm font-bold disabled:opacity-50", how === k ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line")} onClick={() => setHow(k)}>{t(label)}</button>
            ))}
          </div>
          {how === "part" && <input aria-label={t("المبلغ المستلم")} placeholder={t("المبلغ المستلم")} className="input num mt-2 min-h-11 text-center text-lg font-bold" inputMode="decimal" type="number" min={0} step="any" value={part} onChange={(e) => setPart(e.target.value)} />}
          {how === "part" && paid > total && <p role="alert" className="mt-1 text-xs font-semibold text-bad">{t("المبلغ أكبر من الإجمالي. حصّل الزيادة من شاشة التحصيل.")}</p>}
        </fieldset>
        {how !== "" && <p className="mt-3 text-sm text-muted">{t("رصيده بعد العملية")} <b className="text-ink"><Num v={after} dec /></b>{customer.credit_limit > 0 && after > customer.credit_limit && <> <Badge tone="amber">{t("تجاوز الحد")}</Badge></>}</p>}
        <input className="input mt-3" aria-label={t("ملاحظة")} placeholder={t("ملاحظة")} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn-primary mt-3 min-h-12 w-full text-base" disabled={saving || lines.length === 0 || how === "" || partBad} onClick={() => void save()}>{t("تأكيد البيع")}</button>
      </section>
    </div>
  );
}

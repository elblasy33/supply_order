"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Barcode, Camera, Loader2, Trash2 } from "lucide-react";
import { createTrade } from "@/app/actions/trade";
import { lookup } from "@/app/actions/orders";
import { CameraScanner, type ScanResult } from "@/components/camera-scanner";
import { useToast } from "@/components/toast";
import { unlockAudio } from "@/lib/scan/feedback";
import { PartnerPicker, ProductPicker } from "@/components/pickers";
import { convertPrice, InsightButton, Switch, UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Field, money } from "@/components/ui";
import type { LookupLot, LookupPartner, LookupProduct, TradeKind, Uom } from "@/lib/types";
import { useT } from "@/lib/i18n/client";
import { TRADE } from "./labels";

type Row = { product: LookupProduct; qty: string; price: string; disc: string; uom?: Uom; lot?: { id?: number; name: string } };
const rowKey = (r: Row) => `${r.product.id}:${r.lot?.name ?? ""}`;
const baseUnit = (p: LookupProduct) => p.uoms?.find((u) => u.id === p.uom_id) ?? p.uoms?.[0];

export function TradeNewForm({ kind, can }: { kind: TradeKind; can: string[] }) {
  const t = useT();
  const L = TRADE[kind];
  const router = useRouter();
  const { run, busy } = useAction();
  const [partner, setPartner] = useState<LookupPartner | null>(null);
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [withTaxes, setWithTaxes] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [intent] = useState(() => crypto.randomUUID());
  const seePrice = can.includes(kind === "sale" ? "prices.sale" : "prices.cost");
  const seeInfo = can.includes("prices.cost") || can.includes("prices.sale");

  const { push } = useToast();
  const [code, setCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [camera, setCamera] = useState(false);

  function add(p: LookupProduct, lot?: { id?: number; name: string }) {
    setRows((rs) => {
      // a lot fills the row of its item still without a lot; otherwise one row per item and lot
      if (lot) {
        const free = rs.findIndex((r) => r.product.id === p.id && !r.lot && p.tracking !== "none");
        if (free >= 0) return rs.map((r, j) => (j === free ? { ...r, lot } : r));
      }
      const i = rs.findIndex((r) => r.product.id === p.id && (r.lot?.name ?? "") === (lot?.name ?? ""));
      if (i >= 0) {
        if (lot && p.tracking === "serial") return rs;
        return rs.map((r, j) => (j === i ? { ...r, qty: String(Number(r.qty) + 1) } : r));
      }
      return [...rs, { product: p, qty: "1", price: String(p[L.priceKey]), disc: "0", uom: baseUnit(p), lot }];
    });
  }

  // a code is an item barcode/code, or a lot number; on a purchase an unknown code after a tracked item is its new lot
  const known = useRef(new Map<string, { product: LookupProduct; lot?: { id?: number; name: string } }>());
  type Hit = { product: LookupProduct; lot?: { id?: number; name: string } };
  async function resolve(c: string): Promise<Hit | null> {
    const hit = known.current.get(c);
    if (hit) return hit;
    const res = await lookup("product", c, L.role);
    const found = res.ok ? (res.data as LookupProduct[]).filter((p) => p.barcode === c || p.code === c) : [];
    if (found.length === 1) { const v: Hit = { product: found[0] }; known.current.set(c, v); return v; }
    const lots = await lookup("lot", c);
    const exact = lots.ok ? (lots.data as unknown as LookupLot[]).filter((l) => l.name === c) : [];
    if (exact.length === 1) {
      const pr = await lookup("product", exact[0].product.code || exact[0].product.name, L.role);
      const product = pr.ok ? (pr.data as LookupProduct[]).find((p) => p.id === exact[0].product.id) : undefined;
      if (product) return { product, lot: { id: exact[0].id, name: exact[0].name } };
    }
    return null;
  }
  async function scanned(c: string): Promise<ScanResult> {
    const hit = await resolve(c);
    if (hit) { add(hit.product, hit.lot); return { kind: "ok", message: `${hit.product.name}${hit.lot ? ` — ${hit.lot.name}` : " +1"}` }; }
    if (kind === "purchase") {
      const pending = [...rows].reverse().find((r) => r.product.tracking !== "none" && !r.lot);
      if (pending) { setRows((rs) => rs.map((r) => (r === pending ? { ...r, lot: { name: c } } : r))); return { kind: "ok", message: t(`سُجّل رقم التشغيلة الجديد — ${c}`) }; }
    }
    return { kind: "error", message: t(`لا يوجد صنف أو تشغيلة بهذا الكود: ${c}`) };
  }
  async function scanCode() {
    const c = code.trim();
    if (!c) return;
    setScanning(true);
    const r = await scanned(c);
    setScanning(false);
    setCode("");
    if (r.kind === "error") push("error", r.message);
  }
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + Number(r.qty) * Number(r.price) * (1 - Number(r.disc) / 100), 0);
  const valid = !!partner && rows.length > 0 && rows.every((r) => Number(r.qty) > 0);

  async function submit() {
    if (!partner) return;
    const res = await run(`trade-new-${intent}`, (k) => createTrade({
      kind, partner_id: partner.id, with_taxes: withTaxes, partner_ref: ref.trim() || undefined, note: note.trim() || undefined,
      lines: rows.map((r) => ({
        product_id: r.product.id, quantity: Number(r.qty), uom_id: r.uom?.id,
        ...(r.lot?.id ? { lot_id: r.lot.id } : r.lot ? { lot_name: r.lot.name } : {}),
        ...(seePrice ? { price_unit: Number(r.price), discount: Number(r.disc) || 0 } : {}),
      })),
    }, k), { success: t("تم إنشاء الأمر كعرض سعر."), refresh: false });
    if (res.ok) router.push(`${L.base}/${res.data.id}`);
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_22rem]">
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
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <ProductPicker role={L.role} onPick={(p) => add(p)} clearOnPick />
              <div className="relative">
                <Barcode className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                <input dir="ltr" className="input ps-9 font-mono" placeholder={t("أو امسح باركود/تشغيلة ثم Enter")} value={code} disabled={scanning}
                  aria-label={t("مسح باركود صنف أو رقم تشغيلة")} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); scanCode(); } }} />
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
              <tbody className="divide-y divide-line">{rows.map((r, i) => (
                <tr key={rowKey(r)}>
                  <td className="td font-bold">{r.product.name}<div className="num text-xs font-normal text-muted">{r.product.code}</div>
                    {r.lot && <div className="text-xs font-normal text-muted">{r.lot.id ? t("تشغيلة") : t("تشغيلة جديدة")} <span className="num font-semibold text-ink">{r.lot.name}</span></div>}
                    {!r.lot && r.product.tracking !== "none" && <div className="text-xs font-normal text-amber-700">{t("صنف بتتبع: امسح رقم التشغيلة لتحديدها (اختياري)")}</div>}</td>
                  <td className="td"><input aria-label={t("الكمية")} className="input num" type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                  <td className="td"><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id}
                    onChange={(u) => setRow(i, { uom: u, price: String(convertPrice(Number(r.price), r.uom, u)) })} /></td>
                  {seePrice && <>
                    <td className="td"><input aria-label={t("السعر")} className="input num" type="number" min={0} step="any" value={r.price} onChange={(e) => setRow(i, { price: e.target.value })} /></td>
                    <td className="td"><input aria-label={t("خصم %")} className="input num" type="number" min={0} max={100} step="any" value={r.disc} onChange={(e) => setRow(i, { disc: e.target.value })} /></td>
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

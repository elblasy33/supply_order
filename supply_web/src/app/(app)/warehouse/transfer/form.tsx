"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Loader2, Trash2 } from "lucide-react";
import { createTransfer } from "@/app/actions/warehouse";
import { ProductPicker } from "@/components/pickers";
import { lookup } from "@/app/actions/orders";
import type { ScanResult } from "@/components/camera-scanner";
import { StockNote, useLineQuotes } from "@/components/line-pricing";
import { ScanInput } from "@/components/scan-input";
import { baseUnit, matchProduct, plus, scanQuery, scanTarget } from "@/lib/scan/match";
import { UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Field } from "@/components/ui";
import type { LookupProduct, Uom, Warehouse } from "@/lib/types";
import { useHold } from "@/lib/hold";
import { useT } from "@/lib/i18n/client";

type Row = { key: string; product: LookupProduct; qty: string; uom?: Uom; available?: number };

export function TransferForm({ warehouses }: { warehouses: Warehouse[] }) {
  const t = useT();
  const router = useRouter();
  const { run, busy } = useAction();
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState("");
  const [intent] = useState(() => crypto.randomUUID());

  function add(p: LookupProduct, uom = baseUnit(p)) {
    setRows((rs) => {
      const hit = scanTarget(rs, p.id, uom);
      if (hit.index >= 0) return rs.map((r, j) => (j === hit.index ? { ...r, qty: plus(r.qty, hit.add) } : r));
      return [...rs, { key: crypto.randomUUID(), product: p, qty: "1", uom }];
    });
  }
  // only for what the source warehouse has free
  useLineQuotes({ kind: "sale", warehouseId: from || undefined, rows, apply: (quoteOf) => setRows((rs) => rs.map((r) => ({ ...r, available: quoteOf(r)?.available ?? r.available }))) });
  const known = useRef(new Map<string, { product: LookupProduct; uom?: Uom }>());
  async function scanned(c: string): Promise<ScanResult> {
    let hit = known.current.get(c);
    if (!hit) {
      const res = await lookup("product", scanQuery(c));
      if (!res.ok) return { kind: "error", message: t(res.error) };
      const found = matchProduct(res.data as LookupProduct[], c);
      if (!found) return { kind: "error", message: t("لا يوجد صنف بهذا الباركود: {0}", { 0: c }) };
      hit = found;
      known.current.set(c, hit);
    }
    add(hit.product, hit.uom);
    return { kind: "ok", message: `${hit.product.name} +1 ${hit.uom?.name ?? ""}`.trim() };
  }
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = from > 0 && to > 0 && from !== to && rows.length > 0 && rows.every((r) => Number(r.qty) > 0);

  useHold(rows.length > 0 || !!note.trim());

  async function submit() {
    const res = await run(`transfer-${intent}`, (k) => createTransfer({
      from_warehouse_id: from, to_warehouse_id: to, note: note.trim() || undefined,
      lines: rows.map((r) => ({ product_id: r.product.id, quantity: Number(r.qty), uom_id: r.uom?.id })),
    }, k), { success: t("تم إنشاء إذن التحويل. عُدّ الأصناف ثم أكّده."), refresh: false });
    if (res.ok) router.replace(`/warehouse/${res.data.id}`);
  }

  if (warehouses.length < 2) {
    return <p className="card p-6 text-sm text-muted">{t("يلزم مخزنان على الأقل في أودو للتحويل بينهما.")}</p>;
  }
  const select = (value: number, set: (n: number) => void, label: string) => (
    <Field label={label}><select className="input" value={value} onChange={(e) => set(Number(e.target.value))}>
      <option value={0}>{t("اختر المخزن…")}</option>
      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}</select></Field>
  );
  return (
    <div className="space-y-5">
      <section className="card p-5">
        <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[1fr_auto_1fr]">
          {select(from, setFrom, t("من مخزن"))}
          <button type="button" className="btn-ghost mb-1 justify-self-center" aria-label={t("تبديل")} onClick={() => { setFrom(to); setTo(from); }}><ArrowLeftRight className="size-5" /></button>
          {select(to, setTo, t("إلى مخزن"))}
        </div>
        {from > 0 && from === to && <p className="mt-2 text-sm text-bad">{t("اختر مخزنين مختلفين.")}</p>}
        <Field label={t("ملاحظات")} className="mt-4"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </section>
      <section className="card overflow-hidden">
        <div className="border-b border-line p-5">
          <h2 className="mb-3 font-extrabold">{t("الأصناف")}</h2>
          <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
            <ProductPicker onPick={(p) => add(p)} clearOnPick warehouseId={from || undefined} />
            <ScanInput label={t("مسح باركود صنف")} placeholder={t("أو امسح باركود ثم Enter")} onScan={scanned} />
          </div>
        </div>
        {rows.length === 0 ? <p className="px-6 py-10 text-center text-muted">{t("أضف الأصناف المراد تحويلها.")}</p> : (
          <div className="overflow-x-auto"><table className="stack w-full min-w-[32rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th w-32">{t("الكمية")}</th><th className="th w-40">{t("الوحدة")}</th><th className="th w-12" /></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((r, i) => (
              <tr key={r.key}>
                <td className="td font-bold">{r.product.name}{r.product.code && !r.product.name.includes(r.product.code) && <div className="num text-xs font-normal text-muted">{r.product.code}</div>}{from > 0 && <StockNote row={r} rows={rows} />}</td>
                <td className="td" data-l={t("الكمية")}><input aria-label={t("الكمية")} className="input num" type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                <td className="td" data-l={t("الوحدة")}><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id} onChange={(u) => setRow(i, { uom: u })} /></td>
                <td className="td"><button className="btn-ghost px-2 hover:text-bad" aria-label={t("حذف")} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button></td>
              </tr>))}</tbody></table></div>
        )}
      </section>
      <div className="flex justify-end">
        <button className="btn-primary py-2.5" disabled={!valid || busy} onClick={submit}>{busy && <Loader2 className="size-4 animate-spin" />} {t("إنشاء إذن التحويل")}</button>
      </div>
    </div>
  );
}

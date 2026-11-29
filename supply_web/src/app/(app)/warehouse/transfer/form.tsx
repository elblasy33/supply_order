"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Loader2, Trash2 } from "lucide-react";
import { createTransfer } from "@/app/actions/warehouse";
import { ProductPicker } from "@/components/pickers";
import { UnitSelect } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import { Field } from "@/components/ui";
import type { LookupProduct, Uom, Warehouse } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

type Row = { product: LookupProduct; qty: string; uom?: Uom };

export function TransferForm({ warehouses }: { warehouses: Warehouse[] }) {
  const t = useT();
  const router = useRouter();
  const { run, busy } = useAction();
  const [from, setFrom] = useState(warehouses[0]?.id ?? 0);
  const [to, setTo] = useState(warehouses[1]?.id ?? 0);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState("");
  const [intent] = useState(() => crypto.randomUUID());

  function add(p: LookupProduct) {
    setRows((rs) => rs.some((r) => r.product.id === p.id) ? rs
      : [...rs, { product: p, qty: "1", uom: p.uoms?.find((u) => u.id === p.uom_id) ?? p.uoms?.[0] }]);
  }
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = from > 0 && to > 0 && from !== to && rows.length > 0 && rows.every((r) => Number(r.qty) > 0);

  async function submit() {
    const res = await run(`transfer-${intent}`, (k) => createTransfer({
      from_warehouse_id: from, to_warehouse_id: to, note: note.trim() || undefined,
      lines: rows.map((r) => ({ product_id: r.product.id, quantity: Number(r.qty), uom_id: r.uom?.id })),
    }, k), { success: t("تم إنشاء إذن التحويل. عُدّ الأصناف ثم أكّده."), refresh: false });
    if (res.ok) router.push(`/warehouse/${res.data.id}`);
  }

  if (warehouses.length < 2) {
    return <p className="card p-6 text-sm text-muted">{t("يلزم مخزنان على الأقل في أودو للتحويل بينهما.")}</p>;
  }
  const select = (value: number, set: (n: number) => void, label: string) => (
    <Field label={label}><select className="input" value={value} onChange={(e) => set(Number(e.target.value))}>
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
        {from === to && <p className="mt-2 text-sm text-bad">{t("اختر مخزنين مختلفين.")}</p>}
        <Field label={t("ملاحظات")} className="mt-4"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </section>
      <section className="card overflow-hidden">
        <div className="border-b border-line p-5">
          <h2 className="mb-3 font-extrabold">{t("الأصناف")}</h2>
          <ProductPicker onPick={add} clearOnPick />
        </div>
        {rows.length === 0 ? <p className="px-6 py-10 text-center text-muted">{t("أضف الأصناف المراد تحويلها.")}</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[32rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th w-32">{t("الكمية")}</th><th className="th w-40">{t("الوحدة")}</th><th className="th w-12" /></tr></thead>
            <tbody className="divide-y divide-line">{rows.map((r, i) => (
              <tr key={r.product.id}>
                <td className="td font-bold">{r.product.name}<div className="num text-xs font-normal text-muted">{r.product.code}</div></td>
                <td className="td"><input aria-label={t("الكمية")} className="input num" type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                <td className="td"><UnitSelect label={t("الوحدة")} uoms={r.product.uoms} value={r.uom?.id} onChange={(u) => setRow(i, { uom: u })} /></td>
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

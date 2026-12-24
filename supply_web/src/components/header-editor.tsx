"use client";

import { useState } from "react";
import { Pencil, TriangleAlert, Warehouse as WarehouseIcon } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { Field } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { WarehouseSelect } from "@/components/warehouse-select";
import type { ActionResult } from "@/lib/guard";
import type { WarehouseRef } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

type Values = { warehouse_id?: number; ref?: string; note?: string };

/** Warehouse, reference and notes of an order: shown, and changed while the order allows it. */
export function HeaderEditor({ id, warehouse, warehouses, reference, refLabel, note, canEdit, onSave }: {
  id: string; warehouse: WarehouseRef | null; warehouses: WarehouseRef[]; reference: string; refLabel: string; note: string; canEdit: boolean;
  onSave: (values: Values, key: string) => Promise<ActionResult<unknown>>;
}) {
  const t = useT();
  const { run, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [wh, setWh] = useState("");
  const [ref, setRef] = useState("");
  const [text, setText] = useState("");
  function start() { setWh(String(warehouse?.id ?? "")); setRef(reference); setText(note); setOpen(true); }
  const values: Values = {
    ...(wh && Number(wh) !== warehouse?.id ? { warehouse_id: Number(wh) } : {}),
    ...(ref.trim() !== reference ? { ref: ref.trim() } : {}), ...(text.trim() !== note ? { note: text.trim() } : {}),
  };
  async function save() {
    const res = await run(`header-${id}-${JSON.stringify(values)}`, (k) => onSave(values, k), { success: t("تم حفظ بيانات الأمر.") });
    if (res.ok) setOpen(false);
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {warehouse ? <span className="flex items-center gap-1.5"><WarehouseIcon className="size-4 text-muted" /> {t("المخزن")}: <b>{warehouse.name}</b></span>
        : <span className="flex items-center gap-1.5 font-semibold text-warn"><TriangleAlert className="size-4" /> {t("لم يُحدَّد مخزن لهذا الأمر")}</span>}
      {canEdit && <button type="button" className="btn-ghost px-2 py-1 text-xs font-bold text-brand-700 max-lg:min-h-9" onClick={start}><Pencil className="size-3.5" /> {t("تعديل بيانات الأمر")}</button>}
      <Dialog open={open} onClose={() => setOpen(false)} title={t("تعديل بيانات الأمر")}
        footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>{t("تراجع")}</button>
          <button className="btn-primary" disabled={busy || !Object.keys(values).length} onClick={save}>{t("حفظ")}</button></>}>
        <div className="space-y-4">
          <WarehouseSelect warehouses={warehouses} value={wh} onChange={setWh} />
          <Field label={refLabel}><input className="input" value={ref} maxLength={120} onChange={(e) => setRef(e.target.value)} /></Field>
          <Field label={t("ملاحظات")}><textarea className="input min-h-20" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} /></Field>
        </div>
      </Dialog>
    </div>
  );
}

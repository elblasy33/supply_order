"use client";

import { Field } from "@/components/ui";
import type { WarehouseRef } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

/** With several warehouses nothing is chosen in advance: a wrong default moves the wrong stock. */
export const onlyWarehouse = (list: WarehouseRef[]) => (list.length === 1 ? String(list[0].id) : "");

export function WarehouseSelect({ warehouses, value, onChange, label }: { warehouses: WarehouseRef[]; value: string; onChange: (v: string) => void; label?: string }) {
  const t = useT();
  const text = label ?? t("المخزن");
  return (
    <Field label={text}>
      <select aria-label={text} required className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("اختر المخزن…")}</option>
        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </Field>
  );
}

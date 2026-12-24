"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { partnerUpdate } from "@/app/actions/partners";
import { Dialog } from "@/components/dialog";
import { useAction } from "@/components/use-action";
import { Field } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

/** Phone and credit limit (`limit` null: not for this user). */
export function EditPartner({ id, phone, limit }: { id: number; phone: string; limit: number | null }) {
  const t = useT();
  const { run, busy } = useAction();
  const [form, setForm] = useState<{ phone: string; limit: string } | null>(null);
  async function save() {
    if (!form) return;
    const res = await run(`partner-${id}`, (k) => partnerUpdate(id, { phone: form.phone, ...(limit === null ? {} : { credit_limit: Number(form.limit) || 0 }) }, k), { success: t("تم الحفظ.") });
    if (res.ok) setForm(null);
  }
  return (
    <>
      <button className="btn-secondary" onClick={() => setForm({ phone, limit: limit ? String(limit) : "" })}><Pencil className="size-4" /> {limit === null ? t("تعديل الهاتف") : t("الهاتف وحد الائتمان")}</button>
      <Dialog open={!!form} onClose={() => setForm(null)} title={t("تعديل بيانات العميل")} footer={<><button className="btn-secondary" onClick={() => setForm(null)}>{t("تراجع")}</button><button className="btn-primary" disabled={busy || Number(form?.limit) < 0} onClick={save}>{t("حفظ")}</button></>}>
        {form && <div className="space-y-4">
          <Field label={t("الهاتف")}><input className="input num" type="tel" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          {limit !== null && <Field label={t("حد الائتمان")}><input className="input num" type="number" min={0} step="any" placeholder={t("بلا حد")} value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} /></Field>}
          {limit !== null && <p className="text-xs leading-5 text-muted">{t("يظهر تنبيه عند البيع إذا تجاوز رصيد العميل هذا الحد، ولا يمنع البيع. اتركه فارغاً لإلغائه.")}</p>}
        </div>}
      </Dialog>
    </>
  );
}

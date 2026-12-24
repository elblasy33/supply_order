"use client";

import { useState } from "react";
import { Save } from "lucide-react";
import { saveWorkflow } from "@/app/actions/workflow";
import { Switch } from "@/components/order-bits";
import { useAction } from "@/components/use-action";
import type { WorkflowSettings } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

export function WorkflowForm({ initial }: { initial: WorkflowSettings }) {
  const t = useT();
  const { run, busy } = useAction();
  const [v, setV] = useState(initial);
  const set = (patch: Partial<WorkflowSettings>) => setV((x) => ({ ...x, ...patch }));
  const anyMove = v.auto_delivery || v.auto_receipt;
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);

  async function save() {
    const res = await run(`workflow-${JSON.stringify(v)}`, (k) => saveWorkflow(v, k), { success: t("تم حفظ إعدادات سير العمل.") });
    if (res.ok) setV(res.data);
  }

  const card = (title: string, children: React.ReactNode) => (
    <section className="card space-y-4 p-5"><h2 className="font-extrabold">{title}</h2>{children}</section>
  );
  return (
    <div className="max-w-2xl space-y-5">
      {card(t("التسليم والاستلام"), <>
        <Switch checked={v.auto_delivery} onChange={(x) => set({ auto_delivery: x })} label={t("تسليم تلقائي لأوامر العملاء")}
          hint={t("عند تأكيد الأمر يُنشأ إذن التسليم ويُنفَّذ بالكامل دون خطوة المخزن. إن نقص المخزون أو احتاج صنف لرقم تشغيلة يبقى الإذن مفتوحاً للمخزن.")} />
        <Switch checked={v.auto_receipt} onChange={(x) => set({ auto_receipt: x })} label={t("استلام تلقائي لأوامر الموردين")}
          hint={t("عند تأكيد الأمر يُستلم كل شيء مباشرة. الأصناف التي تحتاج رقم تشغيلة يدوي تبقى للمخزن.")} />
      </>)}
      {card(t("الفاتورة"), <>
        <Switch checked={v.auto_invoice && anyMove} disabled={!anyMove} onChange={(x) => set({ auto_invoice: x })} label={t("إنشاء الفاتورة تلقائياً")}
          hint={anyMove ? t("بعد التسليم/الاستلام التلقائي تُنشأ الفاتورة من الكميات الفعلية، وكذلك الإشعار الدائن بعد المرتجع.") : t("فعّل التسليم أو الاستلام التلقائي أولاً.")} />
        <Switch checked={v.auto_post_invoice && v.auto_invoice && anyMove} disabled={!(v.auto_invoice && anyMove)} onChange={(x) => set({ auto_post_invoice: x })} label={t("ترحيل الفاتورة تلقائياً")}
          hint={t("بدونها تبقى الفاتورة مسودة للمراجعة في أودو.")} />
      </>)}
      <div className="flex justify-end">
        <button className="btn-primary" disabled={!dirty || busy} onClick={save}><Save className="size-4" /> {t("حفظ")}</button>
      </div>
    </div>
  );
}

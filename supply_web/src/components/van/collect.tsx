"use client";

import { useState } from "react";
import clsx from "clsx";
import { useToast } from "@/components/toast";
import { Empty, Field, Num, formatDate } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { enqueue } from "@/lib/offline/outbox";
import { today } from "@/lib/tz";
import { round2, type VanCustomer, type VanPack } from "@/lib/van";
import { Owes, StepHeader } from "./bits";
import { saveReceipt } from "./receipt";

export function CollectScreen({ pack, customer }: { pack: VanPack; customer: VanCustomer }) {
  const t = useT();
  const { push } = useToast();
  const open = pack.invoices.filter((i) => i.partner_id === customer.id);
  const [invoice, setInvoice] = useState<number | null>(null); // null: on the account
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const value = round2(Number(amount) || 0);
  const chosen = open.find((i) => i.id === invoice);
  const now = today();

  async function save() {
    setSaving(true);
    try {
      const entry = await enqueue("collect", `${customer.name} · ${value.toFixed(2)}`, {
        partner_id: customer.id, partner: customer.name, amount: value, invoice_id: chosen?.id, invoice: chosen?.name, note: note.trim() || undefined });
      await saveReceipt(entry, customer, pack, customer.balance - value);
      window.location.replace(`#receipt/${entry.key}`);
    } catch {
      setSaving(false);
      push("error", t("تعذّر الحفظ على هذا الجهاز. تأكد من وجود مساحة خالية ثم أعد المحاولة."));
    }
  }
  return (
    <div className="mx-auto max-w-3xl">
      <StepHeader title={t("تحصيل من {0}", { 0: customer.name })} sub={<Owes c={customer} />} />
      <section className="card mb-3 p-4">
        <p className="label">{t("عن أي فاتورة؟")}</p>
        <div className="space-y-2">
          <button type="button" aria-pressed={invoice === null} className={clsx("flex min-h-12 w-full items-center justify-between rounded-xl border-2 px-3 text-sm font-bold", invoice === null ? "border-brand-500 bg-brand-50" : "border-line")} onClick={() => setInvoice(null)}>{t("على الحساب (بدون فاتورة محددة)")}</button>
          {open.slice(0, 30).map((i) => (
            <button key={i.id} type="button" aria-pressed={invoice === i.id} onClick={() => { setInvoice(i.id); setAmount(String(i.residual)); }}
              className={clsx("flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border-2 px-3 py-1.5 text-start text-sm", invoice === i.id ? "border-brand-500 bg-brand-50" : "border-line")}>
              <span className="min-w-0"><b className="num">{i.name}</b><span className={clsx("block text-xs", i.due < now ? "text-bad" : "text-muted")}>{t("تستحق")} <span className="num">{formatDate(i.due)}</span></span></span>
              <b className="shrink-0"><Num v={i.residual} dec /></b>
            </button>
          ))}
        </div>
        {open.length === 0 && <Empty title="لا فواتير مفتوحة" />}
      </section>
      <section className="card space-y-3 p-4">
        <Field label={t("المبلغ المستلم")}><input className="input num min-h-12 text-center text-xl font-black" inputMode="decimal" type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {chosen && value > chosen.residual && <p className="text-xs font-semibold text-warn">{t("الزيادة عن الفاتورة تبقى رصيداً للعميل.")}</p>}
        <Field label={t("ملاحظة")}><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn-primary min-h-12 w-full text-base" disabled={saving || value <= 0} onClick={() => void save()}>{t("تأكيد التحصيل")}</button>
      </section>
    </div>
  );
}

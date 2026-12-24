"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HandCoins, Loader2 } from "lucide-react";
import { payInvoice, payJournals } from "@/app/actions/cash";
import { Dialog } from "@/components/dialog";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { Field, money } from "@/components/ui";
import { today } from "@/lib/tz";
import { useT } from "@/lib/i18n/client";

/** Collect the invoice (or a part of it); the receipt opens next, to print or send. */
export function PayButton({ id, left, currency, sale }: { id: number; left: number; currency: string; sale: boolean }) {
  const t = useT();
  const router = useRouter();
  const { push } = useToast();
  const { run, busy } = useAction();
  const [journals, setJournals] = useState<{ id: number; name: string; balance: number | null }[] | null>(null);
  const [opening, setOpening] = useState(false);
  const [journal, setJournal] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [ref, setRef] = useState("");

  async function open() {
    setOpening(true);
    const res = await payJournals();
    setOpening(false);
    if (!res.ok) return push("error", t(res.error));
    setAmount(String(left)); setDate(today()); setRef("");
    setJournal(res.data.length === 1 ? String(res.data[0].id) : "");
    setJournals(res.data);
  }
  const value = Number(amount), tooMuch = value > left + 0.004;
  async function save() {
    const res = await run(`pay-${id}`, (k) => payInvoice({ id, journal_id: Number(journal), amount: value, date, ref: ref.trim() || undefined }, k), { success: sale ? t("تم التحصيل.") : t("تم السداد."), refresh: false });
    if (res.ok) { setJournals(null); router.push(`/cash/${res.data.id}`); }
  }
  const title = sale ? t("تحصيل الفاتورة") : t("سداد الفاتورة");
  return (
    <>
      <button className="btn-primary" disabled={opening} onClick={open}>{opening ? <Loader2 className="size-4 animate-spin" /> : <HandCoins className="size-4" />} {sale ? t("تحصيل") : t("سداد")}</button>
      <Dialog open={!!journals} onClose={() => setJournals(null)} title={title} footer={<>
        <button className="btn-secondary" onClick={() => setJournals(null)}>{t("تراجع")}</button>
        <button className="btn-primary" disabled={busy || !journal || !(value > 0) || tooMuch} onClick={save}>{busy && <Loader2 className="size-4 animate-spin" />} {title}</button></>}>
        <div className="space-y-4">
          <p className="flex items-center justify-between rounded-xl bg-canvas px-3 py-2 text-sm">{t("المتبقي على الفاتورة")} <b><span className="num text-lg">{money.format(left)}</span> <span className="text-xs text-muted">{currency}</span></b></p>
          <Field label={sale ? t("تدخل خزينة") : t("تخرج من خزينة")}><select className="input" value={journal} onChange={(e) => setJournal(e.target.value)}>
            <option value="">{t("اختر الخزينة…")}</option>
            {journals?.map((j) => <option key={j.id} value={j.id}>{j.name}{j.balance === null ? "" : ` — ${money.format(j.balance)}`}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("المبلغ")}><input className="input num" type="number" min={0} max={left} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label={t("التاريخ")}><input className="input" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          {tooMuch && <p role="alert" className="text-sm font-semibold text-bad">{t("المبلغ أكبر من المتبقي على الفاتورة.")}</p>}
          {!tooMuch && value > 0 && value < left - 0.004 && <p className="text-sm text-muted">{t("دفعة جزئية: يتبقى بعدها")} <b className="num text-ink">{money.format(left - value)}</b></p>}
          <Field label={t("البيان (اختياري)")}><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        </div>
      </Dialog>
    </>
  );
}

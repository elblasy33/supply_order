"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, FileText, Loader2, UserRound } from "lucide-react";
import { ownerTransfer } from "@/app/actions/cash";
import { Dialog } from "@/components/dialog";
import { useAction } from "@/components/use-action";
import { Field, Num, formatDate, money } from "@/components/ui";
import type { OwnerAccount } from "@/lib/types";
import { today } from "@/lib/tz";
import { useT } from "@/lib/i18n/client";

type Journal = { id: number; name: string; balance: number | null };
type Move = { account: OwnerAccount; direction: "in" | "out" };

/** `journals` is null for who may only look. */
export function OwnersPanel({ accounts, journals }: { accounts: OwnerAccount[]; journals: Journal[] | null }) {
  const t = useT();
  const [move, setMove] = useState<Move | null>(null);
  return (
    <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {accounts.map((a) => (
          <section key={a.id} className="card p-5" aria-label={a.partner.name}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold"><UserRound className="size-5 text-muted" />{a.partner.name}</h2>
            <p className="text-xs text-muted">{a.name}</p>
            <p className="mt-3 text-sm text-muted">{a.balance < 0 ? t("عليه للشركة (سحب أكثر مما أودع)") : t("له عند الشركة")}</p>
            <p className="text-3xl font-extrabold"><Num v={Math.abs(a.balance)} dec /> <span className="text-xs font-semibold text-muted">{a.currency}</span></p>
            <dl className="mt-3 grid grid-cols-3 gap-3 border-t border-line pt-3 text-sm">
              <div><dt className="text-xs text-muted">{t("أودع")}</dt><dd className="font-bold"><Num v={a.put_in} dec /></dd></div>
              <div><dt className="text-xs text-muted">{t("سحب")}</dt><dd className="font-bold"><Num v={a.taken} dec /></dd></div>
              <div><dt className="text-xs text-muted">{t("آخر حركة")}</dt><dd className="num font-bold">{formatDate(a.last_date)}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              {journals && <button className="btn-primary" onClick={() => setMove({ account: a, direction: "out" })}><ArrowUpFromLine className="size-4" /> {t("تحويل من خزينة للشريك")}</button>}
              {journals && <button className="btn-secondary" onClick={() => setMove({ account: a, direction: "in" })}><ArrowDownToLine className="size-4" /> {t("إيداع من الشريك")}</button>}
              <Link href={`/owners/${a.id}`} className="btn-ghost"><FileText className="size-4" /> {t("كشف الحساب")}</Link>
            </div>
          </section>
        ))}
      </div>
      {move && journals && <MoveDialog key={`${move.account.id}-${move.direction}`} move={move} journals={journals} onClose={() => setMove(null)} />}
    </>
  );
}

function MoveDialog({ move: { account, direction }, journals, onClose }: { move: Move; journals: Journal[]; onClose: () => void }) {
  const t = useT();
  const router = useRouter();
  const { run, busy } = useAction();
  const [journalId, setJournalId] = useState(journals[0]?.id ?? 0);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [ref, setRef] = useState("");
  const [intent] = useState(() => crypto.randomUUID());
  const out = direction === "out";
  const ready = journalId > 0 && Number(amount) > 0;

  async function save() {
    const res = await run(`owner-${intent}`, (k) => ownerTransfer({
      account_id: account.id, journal_id: journalId, direction, amount: Number(amount), date, ref: ref || undefined }, k),
      { success: t("تم تسجيل الحركة.") });
    if (res.ok) router.push(`/cash/${res.data.id}`); // the receipt, to print or send
  }
  return (
    <Dialog open onClose={onClose} title={`${out ? t("تحويل من خزينة للشريك") : t("إيداع من الشريك")} — ${account.partner.name}`} footer={
      <><button className="btn-ghost" onClick={onClose}>{t("إلغاء")}</button>
        <button className="btn-primary" disabled={!ready || busy} onClick={save}>{busy && <Loader2 className="size-4 animate-spin" />} {t("حفظ")}</button></>}>
      <div className="space-y-4">
        <Field label={out ? t("من خزينة") : t("إلى خزينة")}><select className="input" value={journalId} onChange={(e) => setJournalId(Number(e.target.value))}>
          {journals.map((j) => <option key={j.id} value={j.id}>{j.name}{j.balance !== null && ` — ${money.format(j.balance)}`}</option>)}</select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("المبلغ")}><input className="input" type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label={t("التاريخ")}><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label={t("البيان (اختياري)")}><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <p className="text-xs text-muted">{out ? t("ينقص رصيد الخزينة ويُسجَّل المبلغ سحباً على حساب الشريك، ولا يُحسب مصروفاً.") : t("يزيد رصيد الخزينة ويُسجَّل المبلغ إيداعاً لحساب الشريك، ولا يُحسب مبيعات.")}</p>
      </div>
    </Dialog>
  );
}

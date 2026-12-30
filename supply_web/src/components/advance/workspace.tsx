"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Ban, CheckCheck, FileDown, Pencil, Printer, RotateCcw, Trash2 } from "lucide-react";
import { advanceAction, type AdvanceAction } from "@/app/actions/advance";
import { Dialog } from "@/components/dialog";
import { useAction } from "@/components/use-action";
import { Badge, Num, money } from "@/components/ui";
import type { AdvanceDoc, AdvanceOptions, AdvanceReport } from "@/lib/types";
import { useT } from "@/lib/i18n/client";
import { AdvanceForm } from "./form";
import { ADVANCE, DOC_STATE, PAYMENT_STATE } from "./labels";

const ACTIONS: { key: AdvanceAction; label: string; perm: string; tone: string; icon: React.ReactNode; confirm?: string; ok: string }[] = [
  { key: "validate", label: "اعتماد", perm: "validate", tone: "btn-primary", icon: <CheckCheck className="size-4" />, ok: "تم الاعتماد وأُنشئت المستندات في أودو." },
  { key: "cancel", label: "إلغاء وعكس المستندات", perm: "cancel", tone: "btn-danger", icon: <Ban className="size-4" />, ok: "تم الإلغاء وعكس المستندات.",
    confirm: "ستُلغى الدفعة والفاتورة والأمر في أودو، ويُنشأ مرتجع لما نُفّذ من حركات المخزن. متابعة؟" },
  { key: "draft", label: "إعادته لمسودة", perm: "cancel", tone: "btn-secondary", icon: <RotateCcw className="size-4" />, ok: "عاد المستند مسودة." },
  { key: "delete", label: "حذف المسودة", perm: "edit", tone: "btn-secondary", icon: <Trash2 className="size-4" />, confirm: "ستُحذف هذه المسودة نهائياً. متابعة؟", ok: "حُذفت المسودة." },
];

export function AdvanceWorkspace({ doc, options, can, today }: { doc: AdvanceDoc; options: AdvanceOptions; can: string[]; today: string }) {
  const t = useT();
  const L = ADVANCE[doc.kind];
  const router = useRouter();
  const { run, busy } = useAction();
  const [ask, setAsk] = useState<AdvanceAction | null>(null);
  const [editing, setEditing] = useState(false);
  const has = (p: string) => can.includes(`${L.perm}.${p}`);
  const visible = ACTIONS.filter((a) => doc.allowed_actions.includes(a.key) && has(a.perm));
  const canEdit = doc.allowed_actions.includes("edit") && has("edit");
  const drafts = !can.includes("documents.approve");
  const waiting = doc.state === "validated" && (doc.order?.state === "draft" || doc.invoices.some((m) => m.state === "draft"));
  const hidden = !!doc.prices_hidden;
  const asked = ACTIONS.find((a) => a.key === ask);
  const label = (s: string) => t(DOC_STATE[s] ?? s);

  async function go(a: AdvanceAction) {
    const res = await run(`advance-${doc.id}-${a}`, (k) => advanceAction(doc.kind, doc.id, a, k),
      { success: a === "validate" && drafts ? t("تم: المستندات في أودو مسودة بانتظار الاعتماد.") : t(ACTIONS.find((x) => x.key === a)!.ok), refresh: a !== "delete" });
    if (res.ok && a === "delete") router.push(L.base);
  }

  if (editing && canEdit) return <AdvanceForm kind={doc.kind} can={can} options={options} today={today} doc={doc} onClose={() => setEditing(false)} />;

  const docs = [
    ...(doc.order ? [{ key: `o${doc.order.id}`, name: doc.order.name, kind: t(L.order), state: label(doc.order.state), href: can.includes(L.orderPerm) ? `${L.orderBase}/${doc.order.id}` : null }] : []),
    ...doc.pickings.map((p) => ({ key: `p${p.id}`, name: p.name, kind: p.kind === "delivery" ? t("تسليم") : p.kind === "receipt" ? t("استلام") : t("تحويل"), state: label(p.state), href: can.includes("warehouse.view") ? `/warehouse/${p.id}` : null })),
    ...doc.invoices.map((m) => ({ key: `m${m.id}`, name: m.name || t("مسودة"), kind: t("فاتورة"), state: label(m.state), href: can.includes("invoices.view") ? `/invoices/${m.id}` : null })),
    ...doc.payments.map((p) => ({ key: `y${p.id}`, name: p.name || t("دفعة"), kind: `${t("دفعة")} · ${p.journal}${hidden ? "" : ` · ${money.format(p.amount)}`}`, state: label(p.state), href: null })),
  ];

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[1fr_24rem]">
      <div className="min-w-0 space-y-5">
        <div className="card flex flex-wrap items-center gap-2 p-3 empty:hidden">
          {visible.filter((a) => a.key === "validate").map((a) => <button key={a.key} className={a.tone} disabled={busy} onClick={() => setAsk(a.key)}>{a.icon} {t(a.label)}</button>)}
          {canEdit && <button className="btn-secondary" disabled={busy} onClick={() => setEditing(true)}><Pencil className="size-4" /> {t("تعديل")}</button>}
          {visible.filter((a) => a.key !== "validate").map((a) => (
            <button key={a.key} className={a.tone} disabled={busy} onClick={() => (a.confirm ? setAsk(a.key) : go(a.key))}>{a.icon} {t(a.label)}</button>
          ))}
          {!hidden && <>
            <a className="btn-secondary" target="_blank" rel="noreferrer" href={`/api/print/advance_${doc.kind}/html/${doc.id}`}><Printer className="size-4" /> {t("معاينة")}</a>
            <a className="btn-secondary" href={`/api/print/advance_${doc.kind}/pdf/${doc.id}`}><FileDown className="size-4" /> PDF</a>
          </>}
        </div>

        {waiting && <p className="card border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="status">{t("تحركت البضاعة، والأمر أو الفاتورة ما زالت مسودة في أودو بانتظار الاعتماد.")}</p>}

        {doc.has_discrepancy && (
          <div className="card flex items-start gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="alert">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" />
            <p>{t("المستندات في أودو عُدّلت بعد الاعتماد ولم تعد مطابقة لهذا المستند. راجع جدول المطابقة.")}</p>
          </div>
        )}

        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-4 font-extrabold">{t("الأصناف")} <span className="num text-sm font-semibold text-muted">({doc.lines.length})</span></h2>
          <div className="overflow-x-auto"><table className="stack w-full min-w-[36rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th">{t("الكمية")}</th>
              {!hidden && <><th className="th">{t("السعر")}</th><th className="th">{t("خصم %")}</th><th className="th">{t("الإجمالي")}</th></>}</tr></thead>
            <tbody className="divide-y divide-line">{doc.lines.map((l) => (
              <tr key={l.id}>
                <td className="td"><p className="font-bold">{l.product.name}</p>{!!l.taxes.length && <p className="text-xs text-muted">{l.taxes.join("، ")}</p>}</td>
                <td className="td whitespace-nowrap" data-l={t("الكمية")}><b><Num v={l.quantity} /></b> <span className="text-xs text-muted">{l.uom}</span></td>
                {!hidden && <><td className="td num" data-l={t("السعر")}>{money.format(l.price_unit)}</td><td className="td" data-l={t("خصم %")}><Num v={l.discount} /></td><td className="td num font-semibold" data-l={t("الإجمالي")}>{money.format(l.total)}</td></>}
              </tr>))}</tbody></table></div>
        </section>
        {doc.report && <Comparison r={doc.report} hidden={hidden} />}
      </div>

      <aside className="space-y-5">
        <section className="card p-5">
          <h2 className="mb-3 font-extrabold">{t("الملخص")}</h2>
          <dl className="space-y-2 text-sm">
            <Line label={t("الدفع")}>{doc.payment_mode === "immediate" ? t("دفع فوري") : t("آجل")}</Line>
            {doc.payment_journal && <Line label={t("الخزينة / البنك")}>{doc.payment_journal.name}</Line>}
            {!hidden && <>
              {doc.payment_mode === "immediate" && <Line label={t("المبلغ")}>{doc.payment_amount ? <span className="num">{money.format(doc.payment_amount)}</span> : t("كامل الفاتورة")}</Line>}
              <Line label={t("قبل الضريبة")}><span className="num">{money.format(doc.amount_untaxed)}</span></Line>
              {doc.promo_amount !== 0 && <Line label={t("العروض")}><span className="num">{money.format(doc.promo_amount)}</span></Line>}
              <div className="flex justify-between border-t border-line pt-2 text-base"><dt className="font-bold">{t("الإجمالي")}</dt>
                <dd className="font-extrabold"><span className="num">{money.format(doc.amount_total)}</span> <span className="text-xs text-muted">{doc.currency}</span></dd></div>
            </>}
          </dl>
          {doc.state === "validated" && <Badge className="mt-4" tone={PAYMENT_STATE[doc.payment_state].tone}>{t(PAYMENT_STATE[doc.payment_state].label)}</Badge>}
          {doc.note && <p className="mt-4 whitespace-pre-line rounded-lg bg-canvas p-3 text-sm leading-6">{doc.note}</p>}
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-extrabold">{t("المستندات في أودو")}</h2>
          {docs.length === 0 ? <p className="text-sm text-muted">{t("تُنشأ كلها عند الاعتماد.")}</p> : (
            <ul className="space-y-2">{docs.map((d) => (
              <li key={d.key} className="flex items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 text-sm">
                <div className="min-w-0"><p className="truncate font-bold">{d.name}</p><p className="text-xs text-muted">{d.kind} · {d.state}</p></div>
                {d.href && <a className="btn-ghost px-2 py-1 text-xs font-bold text-brand-700" href={d.href}>{t("فتح")}</a>}
              </li>))}</ul>
          )}
        </section>
      </aside>

      <Dialog open={!!asked} onClose={() => setAsk(null)} title={asked ? t(asked.label) : ""}
        footer={<><button className="btn-secondary" onClick={() => setAsk(null)}>{t("تراجع")}</button>
          <button className={ask === "validate" ? "btn-primary" : "btn-danger"} disabled={busy} onClick={async () => { const a = ask!; setAsk(null); await go(a); }}>{t("نعم، تابع")}</button></>}>
        <p className="text-sm leading-7">{ask === "validate" ? t(drafts ? L.confirmDraft : L.confirm) : asked?.confirm ? t(asked.confirm) : ""}</p>
      </Dialog>
    </div>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><dt className="text-muted">{label}</dt><dd className="font-semibold">{children}</dd></div>;
}

/** What was agreed against what the Odoo documents say now. */
function Comparison({ r, hidden }: { r: AdvanceReport; hidden: boolean }) {
  const t = useT();
  const amount = r.doc_amount + r.promo_amount;
  const rows: { label: string; expected: number; actual: number; money?: boolean }[] = [
    { label: t("كمية الأمر"), expected: r.doc_qty, actual: r.order_qty },
    { label: t("كمية إذن المخزن (بوحدة الصنف)"), expected: r.doc_stock_qty, actual: r.move_qty },
    { label: t("كمية الفاتورة"), expected: r.doc_qty, actual: r.invoiced_qty },
    ...(hidden ? [] : [
      { label: t("قيمة الأمر"), expected: amount, actual: r.order_amount, money: true },
      { label: t("قيمة الفاتورة"), expected: amount, actual: r.invoice_amount, money: true },
    ]),
  ];
  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-line px-5 py-4 font-extrabold">{t("المطابقة")}</h2>
      <div className="overflow-x-auto"><table className="stack w-full">
        <thead className="bg-canvas/60"><tr><th className="th">{t("البند")}</th><th className="th">{t("المتفق عليه")}</th><th className="th">{t("في أودو")}</th><th className="th">{t("الفرق")}</th></tr></thead>
        <tbody className="divide-y divide-line">{rows.map((x) => {
          const diff = x.actual - x.expected;
          const off = Math.abs(diff) > (x.money ? 0.01 : 0.0001);
          return (
            <tr key={x.label}><td className="td font-semibold">{x.label}</td><td className="td" data-l={t("المتفق عليه")}><Num v={x.expected} dec={x.money} /></td><td className="td" data-l={t("في أودو")}><Num v={x.actual} dec={x.money} /></td>
              <td className="td" data-l={t("الفرق")}>{off ? <Badge tone="amber"><Num v={diff} dec={x.money} /></Badge> : <Badge tone="green">{t("مطابق")}</Badge>}</td></tr>
          );
        })}</tbody></table></div>
    </section>
  );
}

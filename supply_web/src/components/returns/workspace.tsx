"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Ban, CheckCheck, FileDown, Pencil, Printer, Trash2 } from "lucide-react";
import { returnAction, type ReturnAction } from "@/app/actions/returns";
import { Dialog } from "@/components/dialog";
import { useAction } from "@/components/use-action";
import { DOC_STATE } from "@/components/advance/labels";
import { Num, money } from "@/components/ui";
import type { ReturnDoc, ReturnSource, WarehouseRef } from "@/lib/types";
import { useT } from "@/lib/i18n/client";
import { ReturnForm } from "./form";
import { RETURN } from "./labels";

const DONE: Record<ReturnAction, string> = { validate: "تم الاعتماد: تحرّك المخزن وعُدّل الحساب.", cancel: "أُلغي المرتجع وعُكس أثره على المخزن والحساب.", delete: "حُذفت المسودة." };
const TITLE: Record<ReturnAction, string> = { validate: "اعتماد المرتجع", cancel: "إلغاء المرتجع", delete: "حذف المسودة" };

export function ReturnWorkspace({ doc, warehouses, can, today, source }: { doc: ReturnDoc; warehouses: WarehouseRef[]; can: string[]; today: string; source?: ReturnSource }) {
  const t = useT();
  const L = RETURN[doc.kind];
  const router = useRouter();
  const { run, busy } = useAction();
  const [ask, setAsk] = useState<ReturnAction | null>(null);
  const [editing, setEditing] = useState(false);
  const [damaged, setDamaged] = useState<Record<string, string>>({});
  const may = (a: "edit" | ReturnAction, perm: string = a) => doc.allowed_actions.includes(a) && can.includes(`${L.perm}.${perm}`);
  const drafts = !can.includes("documents.approve");
  const hidden = !!doc.prices_hidden;
  const sale = doc.kind === "sale";
  const label = (s: string) => t(DOC_STATE[s] ?? s);
  const damagedOf = (l: ReturnDoc["lines"][number]) => damaged[l.id] ?? (l.qty_damaged ? String(l.qty_damaged) : "");
  const wrong = doc.lines.some((l) => Number(damagedOf(l)) < 0 || Number(damagedOf(l)) > l.quantity);

  async function go(a: ReturnAction) {
    const found = a === "validate" && sale ? Object.fromEntries(doc.lines.map((l) => [String(l.id), Number(damagedOf(l)) || 0])) : undefined;
    const res = await run(`return-${doc.id}-${a}`, (k) => returnAction(doc.kind, doc.id, a, found, k), { success: a === "validate" && drafts ? t("تم: المستندات في أودو مسودة بانتظار الاعتماد.") : t(DONE[a]), refresh: a !== "delete" });
    if (res.ok && a === "delete") router.push(L.base);
  }

  if (editing && may("edit")) return <ReturnForm kind={doc.kind} can={can} warehouses={warehouses} today={today} doc={doc} source={source} onClose={() => { setEditing(false); setDamaged({}); }} />;

  const seesInvoices = can.includes("invoices.view");
  const docs = [
    ...(doc.invoice ? [{ key: "i", name: doc.invoice.name, kind: t("الفاتورة الأصلية"), href: seesInvoices ? `/invoices/${doc.invoice.id}` : null }] : []),
    ...doc.pickings.map((p) => ({ key: `p${p.id}`, name: p.name, kind: `${t(p.kind === "receipt" ? "دخول المخزن" : "خروج من المخزن")} · ${label(p.state)}`, href: can.includes("warehouse.view") ? `/warehouse/${p.id}` : null })),
    ...doc.credit_notes.map((m) => ({ key: `m${m.id}`, name: m.name || t("مسودة"), kind: `${t("إشعار خصم")} · ${label(m.state)}`, href: seesInvoices ? `/invoices/${m.id}` : null })),
  ];
  const anyDamaged = doc.lines.some((l) => l.qty_damaged > 0);
  const print = (fmt: string) => `/api/print/goods_return/${fmt}/${doc.id}?side=${doc.kind}`;

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[1fr_24rem]">
      <div className="min-w-0 space-y-5">
        <div className="card flex flex-wrap items-center gap-2 p-3">
          {may("validate") && <button className="btn-primary" disabled={busy} onClick={() => setAsk("validate")}><CheckCheck className="size-4" /> {t("اعتماد")}</button>}
          {may("edit") && <button className="btn-secondary" disabled={busy} onClick={() => setEditing(true)}><Pencil className="size-4" /> {t("تعديل")}</button>}
          {may("cancel") && <button className="btn-danger" disabled={busy} onClick={() => setAsk("cancel")}><Ban className="size-4" /> {t("إلغاء المرتجع")}</button>}
          {may("delete", "edit") && <button className="btn-secondary" disabled={busy} onClick={() => setAsk("delete")}><Trash2 className="size-4" /> {t("حذف المسودة")}</button>}
          <a className="btn-secondary" target="_blank" rel="noreferrer" href={print("html")}><Printer className="size-4" /> {t("معاينة")}</a>
          <a className="btn-secondary" href={print("pdf")}><FileDown className="size-4" /> PDF</a>
        </div>
        {doc.state === "validated" && doc.credit_notes.some((m) => m.state === "draft") && <p className="card border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="status">{t("تحركت البضاعة، وإشعار الخصم ما زال مسودة في أودو: حساب الشريك لم يتغير بعد.")}</p>}
        {doc.state === "draft" && !may("validate") && <p className="card p-4 text-sm text-muted">{t("المرتجع مسودة وينتظر اعتماد المدير أو المحاسب.")}</p>}

        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-4 font-extrabold">{t("الأصناف")} <span className="num text-sm font-semibold text-muted">({doc.lines.length})</span></h2>
          <div className="overflow-x-auto"><table className="stack w-full min-w-[36rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("الصنف")}</th><th className="th">{t("الكمية المرتجعة")}</th>{anyDamaged && <th className="th">{t("منها تالف")}</th>}
              {!hidden && <><th className="th">{t("السعر")}</th><th className="th">{t("خصم %")}</th><th className="th">{t("الإجمالي")}</th></>}</tr></thead>
            <tbody className="divide-y divide-line">{doc.lines.map((l) => (
              <tr key={l.id}>
                <td className="td"><p className="font-bold">{l.product.name}</p>{l.lot_name && <p className="text-xs text-muted">{t("رقم التشغيلة")}: <bdi>{l.lot_name}</bdi></p>}{!!l.taxes.length && <p className="text-xs text-muted">{l.taxes.join("، ")}</p>}</td>
                <td className="td whitespace-nowrap" data-l={t("الكمية المرتجعة")}><b><Num v={l.quantity} /></b> <span className="text-xs text-muted">{l.uom}</span></td>
                {anyDamaged && <td className="td" data-l={t("منها تالف")}>{l.qty_damaged ? <Num v={l.qty_damaged} /> : "—"}</td>}
                {!hidden && <><td className="td num" data-l={t("السعر")}>{money.format(l.price_unit)}</td><td className="td" data-l={t("خصم %")}><Num v={l.discount} /></td><td className="td num font-semibold" data-l={t("الإجمالي")}>{money.format(l.total)}</td></>}
              </tr>))}</tbody></table></div>
        </section>
      </div>

      <aside className="space-y-5">
        <section className="card p-5">
          <h2 className="mb-3 font-extrabold">{t("الملخص")}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted">{t("السبب")}</dt><dd className="text-end font-semibold">{doc.reason}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">{t("سجّله")}</dt><dd className="font-semibold">{doc.created_by}</dd></div>
            {!hidden && <>
              {doc.amount_discount > 0 && <div className="flex justify-between"><dt className="text-muted">{t("نصيب المرتجع من خصم الفاتورة")}</dt><dd className="num font-semibold">−{money.format(doc.amount_discount)}</dd></div>}
              {doc.amount_tax !== 0 && <div className="flex justify-between"><dt className="text-muted">{t("الضريبة")}</dt><dd className="num font-semibold">{money.format(doc.amount_tax)}</dd></div>}
              <div className="flex justify-between border-t border-line pt-2 text-base"><dt className="font-bold">{t("الإجمالي")}</dt>
                <dd className="font-extrabold"><span className="num">{money.format(doc.amount_total)}</span> <span className="text-xs text-muted">{doc.currency}</span></dd></div>
            </>}
          </dl>
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-extrabold">{t("المستندات في أودو")}</h2>
          {docs.length === 0 ? <p className="text-sm text-muted">{t("تُنشأ كلها عند الاعتماد.")}</p> : (
            <ul className="space-y-2">{docs.map((d) => (
              <li key={d.key} className="flex items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 text-sm">
                <div className="min-w-0"><p className="truncate font-bold">{d.name}</p><p className="text-xs text-muted">{d.kind}</p></div>
                {d.href && <a className="btn-ghost px-2 py-1 text-xs font-bold text-brand-700" href={d.href}>{t("فتح")}</a>}
              </li>))}</ul>
          )}
        </section>
      </aside>

      <Dialog open={!!ask} onClose={() => setAsk(null)} title={ask ? t(TITLE[ask]) : ""} wide={ask === "validate" && sale}
        footer={<><button className="btn-secondary" onClick={() => setAsk(null)}>{t("تراجع")}</button>
          <button className={ask === "validate" ? "btn-primary" : "btn-danger"} disabled={busy || (ask === "validate" && wrong)} onClick={async () => { const a = ask!; setAsk(null); await go(a); }}>{t("نعم، تابع")}</button></>}>
        <p className="text-sm leading-7">{ask === "validate" ? t(drafts ? "ستتحرك البضاعة في المخزن الآن، ويبقى إشعار الخصم مسودة في أودو حتى يعتمده المسؤول. متابعة؟" : L.confirm) : ask === "cancel" ? t(L.cancel) : ask ? t("ستُحذف هذه المسودة نهائياً. متابعة؟") : ""}</p>
        {ask === "validate" && sale && (
          <div className="mt-4">
            <p className="mb-2 text-sm font-bold">{t("حالة البضاعة: السليم يرجع للبيع، والتالف لا يدخل الرصيد القابل للبيع.")}</p>
            <ul className="divide-y divide-line rounded-xl border border-line">{doc.lines.map((l) => {
              const n = Number(damagedOf(l)) || 0;
              const pick = (v: number) => setDamaged((d) => ({ ...d, [l.id]: v ? String(v) : "" }));
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <div className="min-w-40 flex-1"><b>{l.product.name}</b> <span className="text-muted"><Num v={l.quantity} /> {l.uom}</span></div>
                  <button type="button" aria-pressed={n === 0} className={clsx("chip", n === 0 ? "border-brand-fill bg-brand-fill text-white" : "border-line bg-surface")} onClick={() => pick(0)}>{t("سليم")}</button>
                  <button type="button" aria-pressed={n === l.quantity} className={clsx("chip", n === l.quantity ? "border-brand-fill bg-brand-fill text-white" : "border-line bg-surface")} onClick={() => pick(l.quantity)}>{t("تالف")}</button>
                  <label className="flex items-center gap-1.5 text-xs text-muted">{t("عدد التالف")}
                    <input aria-label={`${t("عدد التالف")}: ${l.product.name}`} className="input num w-20" type="number" min={0} max={l.quantity} step="any" placeholder="0" value={damagedOf(l)} onChange={(e) => setDamaged((d) => ({ ...d, [l.id]: e.target.value }))} /></label>
                </li>
              );
            })}</ul>
            {wrong && <p className="mt-2 text-sm font-semibold text-bad">{t("عدد التالف لا يزيد على الكمية المرتجعة.")}</p>}
          </div>
        )}
      </Dialog>
    </div>
  );
}

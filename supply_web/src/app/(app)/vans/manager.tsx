"use client";

import { useState } from "react";
import clsx from "clsx";
import { ArrowDown, ArrowUp, Check, MapPin, Pencil, Plus, Trash2, Truck, Undo2 } from "lucide-react";
import { acceptClose, rejectClose, saveVan } from "@/app/actions/vans";
import { Dialog } from "@/components/dialog";
import { PartnerPicker } from "@/components/pickers";
import { useAction } from "@/components/use-action";
import { Badge, Empty, Field, Num, formatDate } from "@/components/ui";
import { WarehouseSelect } from "@/components/warehouse-select";
import { useT } from "@/lib/i18n/client";
import type { VanClose, VanRow } from "@/lib/van";

type Person = { id: number; name: string; ext: number | null };
type Journal = { id: number; name: string; type: string };
type Props = { vans: VanRow[]; closings: VanClose[]; people: Person[]; warehouses: { id: number; name: string }[]; journals: Journal[] };
// Monday = 0 as the server counts; shown from Saturday, the first working day here
const DAYS = [["5", "السبت"], ["6", "الأحد"], ["0", "الاثنين"], ["1", "الثلاثاء"], ["2", "الأربعاء"], ["3", "الخميس"], ["4", "الجمعة"]] as const;

export function VansManager({ vans, closings, people, warehouses, journals }: Props) {
  const t = useT();
  const [edit, setEdit] = useState<VanRow | "new" | null>(null);
  const waiting = closings.filter((c) => c.state === "submitted");
  const accepted = closings.filter((c) => c.state === "accepted");
  return (
    <div className="space-y-6">
      {waiting.length > 0 && (
        <section aria-label={t("تقفيلات بانتظار الاستلام")} className="space-y-3">
          <h2 className="font-extrabold">{t("تقفيلات بانتظار الاستلام")}</h2>
          {waiting.map((c) => <Waiting key={c.id} close={c} journals={journals.filter((j) => !vans.some((v) => v.journal.id === j.id))} />)}
        </section>
      )}
      <section>
        <div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-extrabold">{t("السيارات")}</h2>
          <button className="btn-primary" onClick={() => setEdit("new")}><Plus className="size-4" /> {t("سيارة جديدة")}</button></div>
        {vans.length === 0 && <div className="card"><Empty title="لا سيارات بعد" hint="أضف سيارة واربطها بمندوب ومخزن، ثم يفتح المندوب «وضع المندوب» من جواله." /></div>}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {vans.map((v) => (
            <article key={v.id} className={clsx("card p-4", !v.active && "opacity-60")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><h3 className="flex items-center gap-2 font-extrabold"><Truck className="size-4 shrink-0 text-brand-700" /> {v.name} {!v.active && <Badge>{t("موقوفة")}</Badge>}</h3>
                  <p className="text-sm text-muted">{v.ext_user?.name ?? <span className="font-semibold text-warn">{t("بلا مندوب")}</span>} · {v.warehouse.name}</p></div>
                <button className="btn-ghost size-10 shrink-0 px-0" aria-label={t("تعديل {0}", { 0: v.name })} onClick={() => setEdit(v)}><Pencil className="size-4" /></button>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <Cell label={t("نقدية مع المندوب")}><Num v={v.cash} dec /></Cell>
                <Cell label={t("زيارات اليوم")}><span className="num">{v.today.visited} / {v.today.planned}</span></Cell>
                <Cell label={t("مبيعات اليوم")}><Num v={v.today.sales} dec /></Cell>
                <Cell label={t("المحصّل اليوم")}><Num v={v.today.collected} dec /></Cell>
              </dl>
              <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted"><span className="inline-flex items-center gap-1"><MapPin className="size-3.5" /> {t("{0} عميل على خط السير", { 0: v.route.length })}</span>
                <span>{t("آخر تقفيل")}: {v.last_close ? formatDate(v.last_close, true) : t("لم يحدث")}</span>
                {v.today.notices > 0 && <Badge tone="amber">{t("{0} تحتاج إكمالاً", { 0: v.today.notices })}</Badge>}</p>
            </article>
          ))}
        </div>
      </section>
      {accepted.length > 0 && (
        <section className="card">
          <h2 className="border-b border-line px-5 py-4 font-extrabold">{t("آخر التقفيلات")}</h2>
          <div className="relative overflow-x-auto"><table className="stack w-full min-w-[44rem]">
            <thead className="bg-canvas/60"><tr><th className="th">{t("السيارة")}</th><th className="th">{t("التاريخ")}</th><th className="th">{t("المبيعات")}</th><th className="th">{t("المحصّل")}</th><th className="th">{t("النقدية المستلمة")}</th><th className="th">{t("الفرق")}</th><th className="th">{t("استلمها")}</th></tr></thead>
            <tbody className="divide-y divide-line">{accepted.map((c) => (
              <tr key={c.id}><td className="td font-bold">{c.van.name} <span className="font-normal text-muted">{c.user}</span></td><td className="td num" data-l={t("التاريخ")}>{formatDate(c.date, true)}</td>
                <td className="td" data-l={t("المبيعات")}><Num v={c.sale_total} dec /></td><td className="td" data-l={t("المحصّل")}><Num v={c.collected_total} dec /></td>
                <td className="td" data-l={t("النقدية المستلمة")}><Num v={c.counted_cash} dec /></td><td className="td" data-l={t("الفرق")}><Diff c={c} /></td><td className="td" data-l={t("استلمها")}>{c.accepted_by}</td></tr>))}</tbody>
          </table></div>
        </section>
      )}
      {edit && <VanDialog van={edit === "new" ? null : edit} vans={vans} people={people} warehouses={warehouses} journals={journals.filter((j) => j.type === "cash")} onClose={() => setEdit(null)} />}
    </div>
  );
}

const Cell = ({ label, children }: { label: string; children: React.ReactNode }) => <div><dt className="text-xs text-muted">{label}</dt><dd className="font-extrabold">{children}</dd></div>;

function Diff({ c }: { c: VanClose }) {
  const t = useT();
  const d = c.cash_difference;
  return <span className="inline-flex flex-wrap gap-1">{Math.abs(d) < 0.005 ? <Badge tone="green">{t("مطابق")}</Badge> : <Badge tone={d < 0 ? "red" : "amber"}>{d < 0 ? t("عجز") : t("زيادة")} <Num v={Math.abs(d)} dec /></Badge>}
    {c.stock_differences > 0 && <Badge tone="amber">{t("{0} صنف مختلف", { 0: c.stock_differences })}</Badge>}</span>;
}

function Waiting({ close: c, journals }: { close: VanClose; journals: Journal[] }) {
  const t = useT();
  const { run, busy } = useAction();
  const [journal, setJournal] = useState(journals.length === 1 ? String(journals[0].id) : "");
  const [reject, setReject] = useState(false);
  const off = (c.lines ?? []).filter((l) => l.difference !== 0);
  return (
    <article className="card border-amber-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="font-extrabold">{c.van.name} — {c.user}</h3><p className="text-xs text-muted">{formatDate(c.date, true)} · {t("{0} عميل، {1} بيع", { 0: c.visit_count, 1: c.sale_count })}</p></div>
        <Diff c={c} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Cell label={t("المبيعات")}><Num v={c.sale_total} dec /></Cell><Cell label={t("المحصّل")}><Num v={c.collected_total} dec /></Cell>
        <Cell label={t("المفروض معه")}><Num v={c.expected_cash} dec /></Cell><Cell label={t("ما عدّه")}><Num v={c.counted_cash} dec /></Cell>
      </dl>
      {c.note && <p className="mt-2 text-sm">📝 {c.note}</p>}
      {off.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer py-2 font-bold">{t("فروق البضاعة ({0})", { 0: off.length })}</summary>
        <ul className="divide-y divide-line">{off.map((l) => <li key={l.product.id} className="flex justify-between gap-3 py-1.5"><span>{l.product.name}</span><span>{t("المسجَّل")} <Num v={l.expected} /> · {t("المعدود")} <b><Num v={l.counted} /></b></span></li>)}</ul>
        <p className="mt-1 text-xs text-muted">{t("الفروق تُسجَّل فقط، ولا يتغير رصيد المخزن من هنا.")}</p></details>}
      <div className="mt-4 flex flex-wrap items-end gap-2">
        {c.counted_cash > 0 && <Field label={t("النقدية تدخل خزينة")}><select aria-label={t("النقدية تدخل خزينة")} className="input min-h-10" value={journal} onChange={(e) => setJournal(e.target.value)}><option value="">{t("اختر الخزينة…")}</option>{journals.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}</select></Field>}
        <button className="btn-primary min-h-10" disabled={busy || (c.counted_cash > 0 && !journal)} onClick={() => void run(`accept-${c.id}-${journal}`, (k) => acceptClose(c.id, journal ? Number(journal) : null, k), { success: t("استُلمت العهدة.") })}><Check className="size-4" /> {t("استلمت النقدية")}</button>
        <button className="btn-ghost min-h-10" disabled={busy} onClick={() => setReject(true)}><Undo2 className="size-4" /> {t("إعادة للعدّ")}</button>
      </div>
      {c.cash_difference < 0 && <p className="mt-2 text-xs text-muted">{t("العجز يبقى في خزينة السيارة على المندوب حتى يسلّمه.")}</p>}
      <Dialog open={reject} onClose={() => setReject(false)} title={t("إعادة التقفيل للمندوب")} footer={<><button className="btn-secondary" onClick={() => setReject(false)}>{t("تراجع")}</button>
        <button className="btn-danger" disabled={busy} onClick={async () => { const r = await run(`reject-${c.id}`, (k) => rejectClose(c.id, k), { success: t("أُعيد التقفيل للمندوب.") }); if (r.ok) setReject(false); }}>{t("نعم، يعدّ من جديد")}</button></>}>
        <p className="text-sm leading-7">{t("سيُحذف هذا التقفيل ويرسل المندوب غيره. لا تتأثر المبيعات ولا النقدية.")}</p>
      </Dialog>
    </article>
  );
}

function VanDialog({ van, vans, people, warehouses, journals, onClose }: { van: VanRow | null; vans: VanRow[]; people: Person[]; warehouses: { id: number; name: string }[]; journals: Journal[]; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const others = vans.filter((v) => v.active && v.id !== van?.id);
  const [name, setName] = useState(van?.name ?? "");
  const [warehouse, setWarehouse] = useState(van ? String(van.warehouse.id) : "");
  const [journal, setJournal] = useState(van ? String(van.journal.id) : "");
  const [user, setUser] = useState(String(people.find((p) => p.ext !== null && p.ext === van?.ext_user?.id)?.id ?? ""));
  const [active, setActive] = useState(van?.active ?? true);
  const [route, setRoute] = useState(van?.route ?? []);
  const move = (i: number, d: number) => setRoute((r) => { const c = [...r]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c; });
  async function save() {
    const values = { name, warehouse_id: Number(warehouse), journal_id: journal ? Number(journal) : null, user_id: user ? Number(user) : null, active, route: route.map((s) => ({ partner_id: s.partner.id, days: s.days })) };
    const res = await run(`van-${JSON.stringify(values)}`, (k) => saveVan(van?.id ?? null, values, k), { success: t("تم الحفظ.") });
    if (res.ok) onClose();
  }
  return (
    <Dialog open onClose={onClose} wide title={van ? t("تعديل {0}", { 0: van.name }) : t("سيارة جديدة")} footer={<><button className="btn-ghost" onClick={onClose}>{t("تراجع")}</button>
      <button className="btn-primary" disabled={busy || !name.trim() || !warehouse} onClick={() => void save()}>{t("حفظ")}</button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("اسم السيارة")}><input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t("المندوب")}><select aria-label={t("المندوب")} className="input" value={user} onChange={(e) => setUser(e.target.value)}><option value="">{t("بلا مندوب")}</option>
            {people.filter((p) => p.ext === null || !others.some((v) => v.ext_user?.id === p.ext)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <WarehouseSelect label={t("مخزن السيارة")} value={warehouse} onChange={setWarehouse} warehouses={warehouses.filter((w) => !others.some((v) => v.warehouse.id === w.id))} />
          <Field label={t("خزينة المندوب")}><select aria-label={t("خزينة المندوب")} className="input" value={journal} onChange={(e) => setJournal(e.target.value)}>
            {!van && <option value="">{t("خزينة جديدة لهذه السيارة (الأفضل)")}</option>}
            {journals.filter((j) => !others.some((v) => v.journal.id === j.id)).map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}</select></Field>
        </div>
        <p className="text-xs leading-5 text-muted">{t("كل ما يبيعه المندوب يخرج من مخزن السيارة، وكل ما يحصّله يدخل خزينته وحده، فيُعرف ما معه في أي لحظة.")}</p>
        <div>
          <p className="label">{t("خط السير (بترتيب الزيارة)")}</p>
          <PartnerPicker key={route.length} role="customer" placeholder={t("أضف عميلاً لخط السير…")} onPick={(p) => setRoute((r) => (r.some((s) => s.partner.id === p.id) ? r : [...r, { partner: { id: p.id, name: p.name }, days: "" }]))} />
          <ol className="mt-3 space-y-2">{route.map((s, i) => (
            <li key={s.partner.id} className="rounded-xl border border-line p-3">
              <div className="flex items-center justify-between gap-2"><b className="min-w-0 text-sm"><span className="num text-muted">{i + 1}.</span> {s.partner.name}</b>
                <span className="flex shrink-0"><button type="button" className="btn-ghost size-9 px-0" disabled={i === 0} aria-label={t("تقديم {0}", { 0: s.partner.name })} onClick={() => move(i, -1)}><ArrowUp className="size-4" /></button>
                  <button type="button" className="btn-ghost size-9 px-0" disabled={i === route.length - 1} aria-label={t("تأخير {0}", { 0: s.partner.name })} onClick={() => move(i, 1)}><ArrowDown className="size-4" /></button>
                  <button type="button" className="btn-ghost size-9 px-0 hover:text-bad" aria-label={t("حذف {0}", { 0: s.partner.name })} onClick={() => setRoute((r) => r.filter((x) => x !== s))}><Trash2 className="size-4" /></button></span></div>
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t("أيام زيارة {0}", { 0: s.partner.name })}>
                {DAYS.map(([d, label]) => { const on = s.days.includes(d); return <button key={d} type="button" aria-pressed={on} className={clsx("chip", on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line text-muted")}
                  onClick={() => setRoute((r) => r.map((x) => (x === s ? { ...x, days: on ? x.days.replace(d, "") : [...x.days, d].sort().join("") } : x)))}>{t(label)}</button>; })}
                {!s.days && <span className="self-center text-xs text-muted">{t("كل يوم")}</span>}
              </div>
            </li>))}</ol>
        </div>
        {van && <label className="tap flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {t("السيارة تعمل")}</label>}
      </div>
    </Dialog>
  );
}

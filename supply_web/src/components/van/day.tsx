"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { Banknote, Check, DoorClosed, Phone, Search, ShoppingBag } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { useToast } from "@/components/toast";
import { Badge, Empty, Field, Num, Progress } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { enqueue } from "@/lib/offline/outbox";
import { today } from "@/lib/tz";
import { onRoute, type SyncPayload, type VanCustomer, type VanPack, type VisitResult } from "@/lib/van";
import { goTo } from "./app";
import { Owes, RESULT } from "./bits";

type Filter = { q: string; all: boolean };
const PAGE = 40;

export function DayTab({ pack, filter, setFilter }: { pack: VanPack; filter: Filter; setFilter: (f: Filter) => void }) {
  const t = useT();
  const [shown, setShown] = useState(PAGE);
  const [visit, setVisit] = useState<VanCustomer | null>(null);
  const route = useMemo(() => onRoute(pack, today()), [pack]);
  const seen = useMemo(() => {
    const m = new Map<number, Set<VisitResult>>();
    for (const v of pack.today) m.set(v.partner.id, (m.get(v.partner.id) ?? new Set()).add(v.result));
    return m;
  }, [pack.today]);
  const done = route.filter((id) => seen.has(id)).length;
  const q = filter.q.trim().toLowerCase();
  const all = filter.all || q !== "" || route.length === 0;
  const list = useMemo(() => {
    const byId = new Map(pack.customers.map((c) => [c.id, c]));
    if (!all) return route.map((id) => byId.get(id)).filter((c) => c !== undefined);
    return q ? pack.customers.filter((c) => `${c.name} ${c.phone} ${c.address}`.toLowerCase().includes(q)) : pack.customers;
  }, [pack.customers, route, all, q]);

  return (
    <>
      <section className="card mb-4 grid grid-cols-3 divide-x divide-line p-3 text-center rtl:divide-x-reverse">
        <Stat label={t("مبيعات اليوم")} v={pack.today.reduce((s, v) => s + v.amount_sale, 0)} />
        <Stat label={t("المحصّل اليوم")} v={pack.today.reduce((s, v) => s + v.amount_paid, 0)} />
        <Stat label={t("نقدية معك")} v={pack.cash} />
      </section>
      {route.length > 0 && (
        <div className="card mb-4 p-4">
          <p className="mb-2 flex justify-between text-sm font-bold"><span>{t("خط سير اليوم")}</span><span className="num">{done} / {route.length}</span></p>
          <Progress done={done} total={route.length} />
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 max-sm:basis-full">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input type="search" className="input min-h-11 ps-9" aria-label={t("ابحث عن عميل")} placeholder={t("ابحث عن عميل بالاسم أو الهاتف…")} value={filter.q} onChange={(e) => { setFilter({ ...filter, q: e.target.value }); setShown(PAGE); }} />
        </div>
        {route.length > 0 && !q && ([[false, "خط السير"], [true, "كل العملاء"]] as const).map(([v, label]) => (
          <button key={label} type="button" aria-pressed={filter.all === v} className={clsx("chip min-h-11", filter.all === v ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line text-muted")} onClick={() => setFilter({ ...filter, all: v })}>{t(label)}</button>
        ))}
      </div>
      {list.length === 0 && <div className="card"><Empty title={q ? "لا نتائج" : "لا عملاء بعد"} /></div>}
      <ul className="space-y-2">
        {list.slice(0, shown).map((c) => {
          const results = seen.get(c.id);
          return (
            <li key={c.id} className={clsx("card p-3", results && "border-green-200")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-extrabold">{c.name}</h2>
                  {c.address && <p className="text-xs text-muted">{c.address}</p>}
                  <div className="mt-1"><Owes c={c} /></div>
                </div>
                {results ? <Badge tone="green"><Check className="size-3" /> {[...results].map((r) => t(RESULT[r])).join(t("، "))}</Badge>
                  : c.phone && <a className="btn-ghost size-11 shrink-0 px-0" href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} aria-label={t("اتصال بـ {0}", { 0: c.name })}><Phone className="size-5" /></a>}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <button className="btn-primary min-h-11 px-2" onClick={() => goTo(`sale/${c.id}`)}><ShoppingBag className="size-4" /> {t("بيع")}</button>
                <button className="btn-secondary min-h-11 px-2" onClick={() => goTo(`collect/${c.id}`)}><Banknote className="size-4" /> {t("تحصيل")}</button>
                <button className="btn-secondary min-h-11 px-2" onClick={() => setVisit(c)}><DoorClosed className="size-4" /> {t("بدون بيع")}</button>
              </div>
            </li>
          );
        })}
      </ul>
      {list.length > shown && <button className="btn-secondary mt-3 w-full" onClick={() => setShown(shown + PAGE)}>{t("عرض المزيد ({0})", { 0: list.length - shown })}</button>}
      {visit && <VisitDialog customer={visit} onClose={() => setVisit(null)} />}
    </>
  );
}

function Stat({ label, v }: { label: string; v: number }) {
  return <div className="px-1"><p className="text-xs text-muted">{label}</p><p className="mt-0.5 truncate text-base font-extrabold sm:text-lg"><Num v={v} /></p></div>;
}

const REASONS = ["no_need", "closed", "later", "other"] as const;
function VisitDialog({ customer, onClose }: { customer: VanCustomer; onClose: () => void }) {
  const t = useT();
  const { push } = useToast();
  const [result, setResult] = useState<SyncPayload["visit"]["result"] | "">("");
  const [note, setNote] = useState("");
  async function save() {
    if (!result) return;
    await enqueue("visit", customer.name, { partner_id: customer.id, partner: customer.name, result, note: note.trim() || undefined });
    push("ok", t("سُجّلت الزيارة."));
    onClose();
  }
  return (
    <Dialog open onClose={onClose} title={t("زيارة بدون بيع")} footer={<><button className="btn-ghost" onClick={onClose}>{t("تراجع")}</button>
      <button className="btn-primary" disabled={!result || (result === "other" && !note.trim())} onClick={() => void save()}>{t("تسجيل الزيارة")}</button></>}>
      <p className="mb-3 font-bold">{customer.name}</p>
      <div className="space-y-2">
        {REASONS.map((r) => (
          <label key={r} className={clsx("flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border-2 px-3", result === r ? "border-brand-500 bg-brand-50" : "border-line")}>
            <input type="radio" name="reason" checked={result === r} onChange={() => setResult(r)} /> <b className="text-sm">{t(RESULT[r])}</b>
          </label>
        ))}
      </div>
      <Field label={t("ملاحظة")} className="mt-3"><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

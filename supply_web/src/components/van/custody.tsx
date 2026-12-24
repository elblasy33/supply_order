"use client";

import { useMemo, useRef, useState } from "react";
import { ClipboardCheck, Search } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { useToast } from "@/components/toast";
import { Badge, Empty, Field, Num, formatDate } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { post } from "@/lib/offline/outbox";
import { round2, type VanPack } from "@/lib/van";

export function CustodyTab({ pack, waiting, refresh }: { pack: VanPack; waiting: boolean; refresh: () => Promise<void> }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [closing, setClosing] = useState(false);
  const [shown, setShown] = useState(60);
  const held = useMemo(() => pack.products.filter((p) => Math.abs(p.on_hand) > 1e-6), [pack.products]);
  const list = held.filter((p) => `${p.name} ${p.code} ${p.barcode}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <section className="card mb-4 p-4">
        <p className="text-xs text-muted">{t("نقدية يجب أن تكون معك")}</p>
        <p className="text-3xl font-black"><Num v={pack.cash} dec /> <span className="text-sm font-semibold text-muted">{pack.currency}</span></p>
        {pack.closing ? <p role="status" className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{t("أرسلت تقفيلاً يوم {0} بنقدية {1}، بانتظار استلام المكتب.", { 0: formatDate(pack.closing.date, true), 1: pack.closing.counted_cash })}</p>
          : <button className="btn-primary mt-3 min-h-12 w-full" disabled={waiting} onClick={() => setClosing(true)}><ClipboardCheck className="size-5" /> {t("تقفيل اليوم وتسليم العهدة")}</button>}
        {waiting && !pack.closing && <p className="mt-2 text-xs text-muted">{t("التقفيل بعد أن تُرسل كل العمليات المحفوظة على الجهاز.")}</p>}
      </section>
      <div className="relative mb-3"><Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input type="search" className="input min-h-11 ps-9" aria-label={t("ابحث في بضاعة السيارة")} placeholder={t("ابحث في بضاعة السيارة…")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <section className="card">
        <h2 className="border-b border-line px-4 py-3 font-extrabold">{t("بضاعة السيارة")} <span className="num text-sm text-muted">({held.length})</span></h2>
        {list.length === 0 && <Empty title={q ? "لا نتائج" : "لا بضاعة مسجَّلة في السيارة"} />}
        <ul className="divide-y divide-line">{list.slice(0, shown).map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"><span className="min-w-0"><b>{p.name}</b><span className="block text-xs text-muted"><span className="num">{p.code || p.barcode}</span></span></span>
            <span className="shrink-0 font-extrabold">{p.on_hand < 0 ? <Badge tone="red"><Num v={p.on_hand} /></Badge> : <Num v={p.on_hand} />} <span className="text-xs font-normal text-muted">{p.uom}</span></span></li>))}</ul>
      </section>
      {list.length > shown && <button className="btn-secondary mt-3 w-full" onClick={() => setShown(shown + 60)}>{t("عرض المزيد ({0})", { 0: list.length - shown })}</button>}
      {closing && <CloseDialog pack={pack} held={held} onClose={() => setClosing(false)} refresh={refresh} />}
    </>
  );
}

function CloseDialog({ pack, held, onClose, refresh }: { pack: VanPack; held: VanPack["products"]; onClose: () => void; refresh: () => Promise<void> }) {
  const t = useT();
  const { push } = useToast();
  const [cash, setCash] = useState("");
  const [note, setNote] = useState("");
  const [counting, setCounting] = useState(false);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const key = useRef<string>(undefined);
  const diff = round2(Number(cash || 0) - pack.cash);
  const stock = held.filter((p) => (counts[p.id] ?? "") !== "").map((p) => ({ product_id: p.id, counted: Math.max(0, Number(counts[p.id]) || 0) }));
  async function send() {
    setBusy(true);
    key.current ??= crypto.randomUUID();
    const res = await post("close", key.current, new Date().toISOString(), { counted_cash: Number(cash), note: note.trim() || undefined, stock });
    setBusy(false);
    if (res === "offline") return push("error", t("التقفيل يحتاج اتصالاً بالإنترنت."));
    if (res === "signed_out") return push("error", t("انتهت الجلسة، سجّل الدخول من جديد."));
    if (!res.ok) { key.current = undefined; return push("error", res.error); }
    push("ok", t("أُرسل التقفيل. سلّم النقدية للمكتب."));
    onClose();
    await refresh();
  }
  return (
    <Dialog open onClose={onClose} wide title={t("تقفيل اليوم وتسليم العهدة")} footer={<><button className="btn-ghost" onClick={onClose}>{t("تراجع")}</button>
      <button className="btn-primary" disabled={busy || cash.trim() === "" || Number(cash) < 0} onClick={() => void send()}>{t("إرسال التقفيل")}</button></>}>
      <div className="space-y-4">
        <Field label={t("عدّ النقدية التي معك واكتبها")}><input className="input num min-h-12 text-center text-xl font-black" inputMode="decimal" type="number" min={0} step="any" value={cash} onChange={(e) => setCash(e.target.value)} /></Field>
        {cash.trim() !== "" && <p role="status" className="text-sm">{t("المفروض")} <b><Num v={pack.cash} dec /></b> · {diff === 0 ? <Badge tone="green">{t("مطابق")}</Badge> : diff < 0 ? <Badge tone="red">{t("عجز")} <Num v={-diff} dec /></Badge> : <Badge tone="amber">{t("زيادة")} <Num v={diff} dec /></Badge>}</p>}
        {!counting ? <button type="button" className="btn-secondary w-full" onClick={() => setCounting(true)}>{t("عدّ بضاعة السيارة أيضاً (اختياري)")}</button> : (
          <div><p className="label">{t("اكتب ما عددته فقط، واترك الباقي فارغاً")}</p>
            <ul className="divide-y divide-line rounded-xl border border-line">{held.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm"><span className="min-w-0"><b>{p.name}</b><span className="block text-xs text-muted">{t("المسجَّل")} <Num v={p.on_hand} /> {p.uom}</span></span>
                <input aria-label={t("المعدود من {0}", { 0: p.name })} className="input num min-h-11 w-24 shrink-0 text-center" inputMode="decimal" type="number" min={0} step="any" value={counts[p.id] ?? ""} onChange={(e) => setCounts((c) => ({ ...c, [p.id]: e.target.value }))} /></li>))}</ul></div>
        )}
        <Field label={t("ملاحظة")}><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

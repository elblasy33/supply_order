"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, CloudUpload, TriangleAlert } from "lucide-react";
import { useCan } from "@/components/can";
import { PrintButton } from "@/components/print-button";
import { WhatsAppButton } from "@/components/whatsapp";
import { Badge, Num, formatDate, money } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import type { Entry } from "@/lib/offline/outbox";
import { kvGet, kvSet } from "@/lib/offline/store";
import { lineTotal, visitOf, type SaleLine, type VanCustomer, type VanPack } from "@/lib/van";
import { goTo } from "./app";
import { StepHeader } from "./bits";

type Kept = { at: string; partner: { id: number; name: string; phone: string }; van: string; currency: string; lines: SaleLine[]; total: number; paid: number; invoice?: string; note?: string; balance: number };

/** What the customer is told, as it was at the door; kept on the device so it can be shown or sent again. */
export async function saveReceipt(e: Entry, c: VanCustomer, pack: VanPack, balance: number) {
  const v = visitOf(e)!;
  const kept: Kept = {
    at: e.at, partner: { id: c.id, name: c.name, phone: c.phone }, van: pack.van.name, currency: pack.currency, total: v.amount_sale, paid: v.amount_paid, balance, note: v.note || undefined,
    lines: "lines" in e.payload && e.kind === "sale" ? (e.payload.lines as SaleLine[]) : [], invoice: e.kind === "collect" ? (e as Entry<"collect">).payload.invoice : undefined,
  };
  await kvSet(`receipt:${e.key}`, kept).catch(() => {}); // the operation itself is already safe in the outbox
}

export function ReceiptScreen({ pack, id, entries }: { pack: VanPack; id: string; entries: Entry[] }) {
  const t = useT();
  const can = useCan();
  const [kept, setKept] = useState<Kept | null | undefined>(undefined);
  useEffect(() => { let live = true; kvGet<Kept>(`receipt:${id}`).then((r) => { if (live) setKept(r ?? null); }).catch(() => { if (live) setKept(null); }); return () => { live = false; }; }, [id]);
  const visit = pack.today.find((v) => v.key === id);
  const waiting = entries.find((e) => e.key === id);
  if (kept === undefined) return null;
  if (!kept && !visit) return <div className="mx-auto max-w-xl"><StepHeader title={t("الإيصال غير موجود على هذا الجهاز")} /></div>;
  const r: Kept = kept ?? { at: visit!.date, partner: { ...visit!.partner, phone: pack.customers.find((c) => c.id === visit!.partner.id)?.phone ?? "" }, van: pack.van.name, currency: pack.currency, lines: [], total: visit!.amount_sale, paid: visit!.amount_paid, balance: NaN, note: visit!.note };
  const sale = r.total > 0 || r.lines.length > 0;
  const title = sale ? t("إيصال بيع") : t("إيصال قبض");
  const doc = visit?.invoice?.name || visit?.payment?.name || "";
  const text = [
    `${title}${doc ? ` ${doc}` : ""}`, formatDate(r.at, true),
    ...r.lines.map((l) => `${l.name}: ${l.quantity} ${l.uom} × ${money.format(l.price_unit)}${l.discount ? ` (-${l.discount}%)` : ""} = ${money.format(lineTotal(l))}`),
    ...(sale ? [t("الإجمالي: {0} {1}", { 0: money.format(r.total), 1: r.currency })] : []),
    t("المدفوع: {0} {1}", { 0: money.format(r.paid), 1: r.currency }),
    ...(Number.isNaN(r.balance) ? [] : [t("رصيد الحساب: {0} {1}", { 0: money.format(r.balance), 1: r.currency })]),
  ].join("\n");
  return (
    <div className="mx-auto max-w-xl">
      <StepHeader title={title} />
      <div className="no-print mb-3">
        {waiting?.state === "failed" ? <p role="alert" className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800"><TriangleAlert className="size-4 shrink-0" /> {t("رفضها أودو:")} {t(waiting.error ?? "")}</p>
          : waiting || !visit?.id ? <p role="status" className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800"><CloudUpload className="size-4 shrink-0" /> {t("محفوظة على الجهاز، وستُرسل إلى أودو وحدها.")}</p>
          : <p role="status" className="flex items-center gap-2 rounded-xl bg-green-50 px-3 py-2 text-sm font-semibold text-green-800"><Check className="size-4 shrink-0" /> {t("سُجّلت في أودو")} {doc && <span className="num">{doc}</span>}</p>}
        {visit?.notice && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{visit.notice}</p>}
      </div>
      <article className="card receipt p-5">
        <header className="border-b border-line pb-3 text-center">
          <p className="font-extrabold">{r.van}</p>
          <p className="text-lg font-black">{title}</p>
          <p className="text-xs text-muted"><span className="num">{formatDate(r.at, true)}</span></p>
          {doc && <p className="text-sm font-bold"><span className="num">{doc}</span></p>}
        </header>
        <p className="py-3 text-sm">{t("العميل")}: <b>{r.partner.name}</b></p>
        {r.lines.length > 0 && <ul className="divide-y divide-dashed divide-line border-y border-line text-sm">{r.lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-3 py-2"><span className="min-w-0">{l.name}<span className="block text-xs text-muted"><Num v={l.quantity} /> {l.uom} × <Num v={l.price_unit} dec />{l.discount > 0 && <> (−<Num v={l.discount} />%)</>}</span></span><b><Num v={lineTotal(l)} dec /></b></li>))}</ul>}
        <dl className="space-y-1 pt-3 text-sm">
          {sale && <div className="flex justify-between text-base font-black"><dt>{t("الإجمالي")}</dt><dd><Num v={r.total} dec /> {r.currency}</dd></div>}
          <div className="flex justify-between"><dt>{t("المدفوع")}</dt><dd className="font-bold"><Num v={r.paid} dec /> {r.currency}</dd></div>
          {r.invoice && <div className="flex justify-between"><dt>{t("عن الفاتورة")}</dt><dd className="num">{r.invoice}</dd></div>}
          {!Number.isNaN(r.balance) && <div className="flex justify-between"><dt>{t("رصيد الحساب بعدها")}</dt><dd><Num v={r.balance} dec /> {r.currency}</dd></div>}
          {r.note && <div className="flex justify-between gap-4"><dt>{t("ملاحظة")}</dt><dd>{r.note}</dd></div>}
        </dl>
        {r.paid === 0 && sale && <p className="mt-3 text-center"><Badge tone="amber">{t("آجل")}</Badge></p>}
      </article>
      <div className="no-print mt-4 grid grid-cols-2 gap-2 [&>*]:min-h-11">
        <WhatsAppButton partnerId={r.partner.id} phone={r.partner.phone} text={text} />
        <PrintButton label={t("طباعة الإيصال")} />
        {visit?.invoice && can.has("invoices.view") && <Link className="btn-secondary col-span-2" href={`/invoices/${visit.invoice.id}`}>{t("فتح الفاتورة")}</Link>}
        <button className="btn-primary col-span-2" onClick={() => goTo("day")}>{t("العميل التالي")}</button>
      </div>
    </div>
  );
}

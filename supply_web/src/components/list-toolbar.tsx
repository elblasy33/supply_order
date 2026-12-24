"use client";

import Link, { useLinkStatus } from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, FileSpreadsheet, Search, SlidersHorizontal, X } from "lucide-react";
import { today } from "@/lib/tz";
import { useT } from "@/lib/i18n/client";

type SP = Record<string, string | undefined>;
export type ChipGroup = { label: string; field: string; options: readonly (readonly [string, string])[]; current?: string };
const SORTS = [["", "الأحدث أولاً"], ["old", "الأقدم أولاً"], ["high", "الأعلى قيمة"], ["low", "الأقل قيمة"], ["partner", "حسب الاسم"]] as const;

function address(base: string, sp: SP, patch: SP) {
  const merged: SP = { ...sp, page: undefined, ...patch };
  const qs = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1]));
  return `${base}${qs.size ? `?${qs}` : ""}`;
}
const shift = (days: number) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Dims while the list it leads to is on its way. */
function Waiting({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={clsx(pending && "animate-pulse opacity-60")}>{children}</span>;
}

/** Search, filters, period, order and the Excel file of a list; all of it lives in the address, so it can be shared and survives "back". */
export function ListToolbar({ base, list, sp, placeholder, chips = [], amounts = false, dates = true, sorts, children }: {
  base: string; list: string; sp: SP; placeholder?: string; chips?: ChipGroup[]; amounts?: boolean; dates?: boolean;
  /** the orders of a list that has no dates */
  sorts?: readonly (readonly [string, string])[]; children?: React.ReactNode;
}) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(!!(sp.from || sp.to || sp.sort));
  const go = (patch: SP) => router.push(address(base, sp, patch), { scroll: false });
  const month = `${today().slice(0, 8)}01`;
  const presets: [string, string, string][] = [[t("اليوم"), today(), today()], [t("آخر 7 أيام"), shift(-6), today()], [t("هذا الشهر"), month, today()]];
  const active = !!(sp.q || sp.from || sp.to || sp.sort || chips.some((c) => sp[c.field]));
  return (
    <div className="card mb-4 space-y-3 p-4">
      <div className="flex gap-2">
        {placeholder && (
          <form action={base} className="relative min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() }); }}>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input key={sp.q ?? ""} name="q" type="search" enterKeyHint="search" defaultValue={sp.q} className="input ps-9" placeholder={placeholder} aria-label={t("بحث")} />
            {Object.entries(sp).filter(([k, v]) => v && k !== "q" && k !== "page").map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          </form>
        )}
        {dates && <button type="button" className={clsx("btn-secondary px-3 lg:hidden", open && "border-brand-500 text-brand-700")} aria-expanded={open} aria-label={t("التاريخ والترتيب")} onClick={() => setOpen((v) => !v)}><SlidersHorizontal className="size-4" /></button>}
        <a className="btn-secondary ms-auto px-3" href={address(`/api/export/${list}`, sp, {})} title={t("تصدير Excel")} aria-label={t("تصدير Excel")}><FileSpreadsheet className="size-4" /><span className="max-sm:hidden">Excel</span></a>
      </div>
      {chips.map((c) => (
        <div key={c.field} className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-bold text-muted">{t(c.label)}</span>
          {c.options.map(([v, text]) => {
            const on = (c.current ?? sp[c.field] ?? "") === v;
            return <Link key={v} href={address(base, sp, { [c.field]: v })} scroll={false} aria-current={on ? "true" : undefined}
              className={clsx("chip", on ? "border-brand-fill bg-brand-fill text-white" : "border-line bg-surface hover:border-brand-200")}><Waiting>{t(text)}</Waiting></Link>;
          })}
        </div>
      ))}
      {children}
      {dates && (
        <div className={clsx("flex flex-wrap items-center gap-2 text-sm", !open && "max-lg:hidden")}>
          <span className="text-xs font-bold text-muted">{t("التاريخ")}</span>
          <input key={`f${sp.from ?? ""}`} type="date" className="input num w-auto py-1.5" aria-label={t("من تاريخ")} defaultValue={sp.from} max={sp.to} onChange={(e) => go({ from: e.target.value })} />
          <span className="text-muted">←</span>
          <input key={`t${sp.to ?? ""}`} type="date" className="input num w-auto py-1.5" aria-label={t("إلى تاريخ")} defaultValue={sp.to} min={sp.from} onChange={(e) => go({ to: e.target.value })} />
          {presets.map(([label, from, to]) => {
            const on = sp.from === from && sp.to === to;
            return <button key={label} type="button" className={clsx("chip", on ? "border-brand-fill bg-brand-fill text-white" : "border-line bg-surface hover:border-brand-200")} aria-pressed={on} onClick={() => go(on ? { from: "", to: "" } : { from, to })}>{label}</button>;
          })}
          <select className="input w-auto py-1.5 lg:ms-auto" aria-label={t("الترتيب")} value={sp.sort ?? ""} onChange={(e) => go({ sort: e.target.value })}>
            {SORTS.filter(([v]) => amounts || (v !== "high" && v !== "low")).map(([v, text]) => <option key={v} value={v}>{t(text)}</option>)}
          </select>
        </div>
      )}
      {sorts && (
        <select className="input w-auto py-1.5" aria-label={t("الترتيب")} value={sp.sort ?? ""} onChange={(e) => go({ sort: e.target.value })}>
          {sorts.map(([v, text]) => <option key={v} value={v}>{t(text)}</option>)}
        </select>
      )}
      {active && <Link href={base} className="tap inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline"><X className="size-3.5" /> {t("مسح كل المرشحات")}</Link>}
    </div>
  );
}

export function Pager({ base, sp, page, pages }: { base: string; sp: SP; page: number; pages: number }) {
  const t = useT();
  if (pages <= 1) return null;
  const link = (to: number, children: React.ReactNode) => <Link className="btn-secondary" href={address(base, sp, { page: String(to) })}><Waiting><span className="inline-flex items-center gap-2">{children}</span></Waiting></Link>;
  return (
    <nav className="mt-3 flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-sm" aria-label={t("الصفحات")}>
      {page > 1 ? link(page - 1, <><ChevronRight className="size-4 ltr:rotate-180" /> {t("السابق")}</>) : <span />}
      <span className="text-muted">{t("صفحة")} <span className="num">{page}</span> {t("من")} <span className="num">{pages}</span></span>
      {page < pages ? link(page + 1, <>{t("التالي")} <ChevronLeft className="size-4 ltr:rotate-180" /></>) : <span />}
    </nav>
  );
}

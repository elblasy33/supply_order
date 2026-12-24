"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { History, Loader2, TriangleAlert } from "lucide-react";
import { lastOrder, partnerStatus } from "@/app/actions/partners";
import { useCan } from "@/components/can";
import { useToast } from "@/components/toast";
import { money } from "@/components/ui";
import type { OrderTemplate, PartnerStatus } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

/** Before selling: is this customer late, or over their credit limit (with this order's total)? It warns, it never blocks. */
export function PartnerAlert({ partner, kind, total, className }: { partner: { id: number }; kind: "sale" | "purchase"; total: number; className?: string }) {
  const t = useT();
  const can = useCan();
  const role = kind === "sale" ? "customer" : "vendor";
  const [got, setGot] = useState<{ key: string; data: PartnerStatus } | null>(null);
  const key = `${role}:${partner.id}`;
  useEffect(() => {
    let live = true;
    partnerStatus(partner.id, role).then((res) => { if (live && res.ok) setGot({ key, data: res.data }); });
    return () => { live = false; };
  }, [key, partner.id, role]);
  const s = got?.key === key ? got.data : null;
  if (!s) return null;
  const amount = (v: number) => <b className="num">{money.format(v)}</b>;
  const sale = kind === "sale";
  const over = s.over_limit || (!s.hidden && s.credit_limit > 0 && s.balance + total > s.credit_limit + 0.005);
  const warnings = sale ? [
    s.overdue_days > 0 && <p key="late">{t("متأخر في السداد منذ {0} يوم.", { 0: s.overdue_days })} {!s.hidden && <>{t("المتأخر")}: {amount(s.overdue)}</>}</p>,
    over && <p key="over">{s.hidden || s.over_limit ? t("تجاوز حد الائتمان.") : t("هذا الأمر سيتجاوز حد الائتمان.")} {!s.hidden && <>{t("الحد")}: {amount(s.credit_limit)}</>}</p>,
  ].filter(Boolean) : [];
  if (!warnings.length && s.hidden) return null;
  return (
    <div role={warnings.length ? "alert" : undefined} className={clsx("flex items-start gap-2 rounded-xl px-3 py-2 text-sm", warnings.length ? "bg-amber-50 text-amber-800" : "bg-canvas text-muted", className)}>
      {warnings.length > 0 && <TriangleAlert className="mt-0.5 size-4 shrink-0" />}
      <div className="min-w-0 flex-1">
        {warnings}
        {!s.hidden && <p>{sale ? t("الرصيد المستحق لنا") : t("الرصيد المستحق علينا")}: {amount(s.balance)}</p>}
      </div>
      {can.has("partners.view") && <a className="tap shrink-0 font-semibold text-brand-700 hover:underline" target="_blank" rel="noreferrer" href={`/partners/${role}/${s.id}`}>{t("الملف")}</a>}
    </div>
  );
}

/** Fills an empty document with what this partner took last time. */
export function RepeatLast({ source, kind, partnerId, onLoad, className }: { source: "supply" | "trade"; kind: "sale" | "purchase"; partnerId: number; onLoad: (tpl: OrderTemplate) => void; className?: string }) {
  const t = useT();
  const { push } = useToast();
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    const res = await lastOrder(source, kind, partnerId);
    setBusy(false);
    if (!res.ok) return push("error", t(res.error));
    if (!res.data || res.data.lines.length === 0) return push("info", t("لا يوجد طلب سابق لهذا الشريك."));
    onLoad(res.data);
    push("ok", t("أُضيفت أصناف {0} بأسعار اليوم.", { 0: res.data.order.name }));
    if (res.data.skipped.length) push("info", t("أصناف لم تعد متاحة ولم تُضف: {0}", { 0: res.data.skipped.join("، ") }));
  }
  return (
    <div className={className}>
      <button type="button" className="btn-secondary" disabled={busy} onClick={load}>{busy ? <Loader2 className="size-4 animate-spin" /> : <History className="size-4" />} {t("كرّر آخر طلب")}</button>
    </div>
  );
}

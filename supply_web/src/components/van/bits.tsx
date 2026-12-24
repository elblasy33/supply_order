"use client";

import { ChevronRight } from "lucide-react";
import { Badge, Num } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import type { VanCustomer, VisitResult } from "@/lib/van";

export const RESULT: Record<VisitResult, string> = { sale: "بيع", collect: "تحصيل", no_need: "لا يحتاج شيئاً", closed: "المحل مغلق", later: "طلب العودة لاحقاً", other: "سبب آخر" };

/** What he owes, said the way it is asked for at the door. */
export function Owes({ c }: { c: VanCustomer }) {
  const t = useT();
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs">
      {Math.abs(c.balance) < 0.005 ? <span className="text-muted">{t("لا رصيد")}</span>
        : c.balance > 0 ? <span className="text-muted">{t("عليه")} <b className="text-ink"><Num v={c.balance} dec /></b></span>
        : <span className="text-muted">{t("له")} <b className="text-ink"><Num v={-c.balance} dec /></b></span>}
      {c.overdue > 0 && <Badge tone="red">{t("متأخر {0} يوم", { 0: c.overdue_days })}</Badge>}
      {c.credit_limit > 0 && c.balance > c.credit_limit && <Badge tone="amber">{t("تجاوز الحد")}</Badge>}
    </span>
  );
}

export function StepHeader({ title, sub }: { title: string; sub?: React.ReactNode }) {
  const t = useT();
  return (
    <header className="no-print mb-4 flex items-center gap-2">
      <button type="button" className="btn-ghost -ms-2 min-h-11 px-2" aria-label={t("رجوع")} onClick={() => { if (window.history.length > 1) window.history.back(); else window.location.hash = "day"; }}><ChevronRight className="size-6 ltr:rotate-180" /></button>
      <div className="min-w-0"><h1 className="truncate text-lg font-extrabold">{title}</h1>{sub}</div>
    </header>
  );
}

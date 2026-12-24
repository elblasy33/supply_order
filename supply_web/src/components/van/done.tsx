"use client";

import { ChevronLeft } from "lucide-react";
import { Badge, Empty, Num, formatDate } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import type { Entry } from "@/lib/offline/outbox";
import type { VanPack } from "@/lib/van";
import { goTo } from "./app";
import { RESULT } from "./bits";

export function DoneTab({ pack, entries }: { pack: VanPack; entries: Entry[] }) {
  const t = useT();
  if (pack.today.length === 0) return <div className="card"><Empty title="لا عمليات اليوم بعد" hint="كل بيع أو تحصيل أو زيارة يظهر هنا فور تسجيله." /></div>;
  return (
    <ul className="card divide-y divide-line">
      {pack.today.map((v) => {
        const mine = entries.find((e) => e.key === v.key);
        const body = <>
          <span className="min-w-0 flex-1"><b className="block text-sm">{v.partner.name}</b>
            <span className="text-xs text-muted">{t(RESULT[v.result])} · <span className="num">{formatDate(v.date, true).slice(-5)}</span>{v.note && <> · {v.note}</>}</span>
            <span className="mt-0.5 flex flex-wrap gap-1">{mine ? <Badge tone={mine.state === "failed" ? "red" : "amber"}>{mine.state === "failed" ? t("مرفوضة") : t("لم تُرسل بعد")}</Badge> : v.invoice?.name && <span className="num text-xs text-muted">{v.invoice.name}</span>}
              {v.notice && <Badge tone="amber">{t("يكملها المكتب")}</Badge>}</span></span>
          <span className="shrink-0 text-end text-sm">{v.amount_sale > 0 && <b className="block"><Num v={v.amount_sale} dec /></b>}{v.amount_paid > 0 && <span className="text-ok">{t("نقدي")} <Num v={v.amount_paid} dec /></span>}</span>
        </>;
        return <li key={v.key || v.id}>{v.key && (v.result === "sale" || v.result === "collect")
          ? <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-canvas" onClick={() => goTo(`receipt/${v.key}`)}>{body}<ChevronLeft className="size-4 shrink-0 text-muted ltr:rotate-180" /></button>
          : <div className="flex items-center gap-3 px-4 py-3">{body}</div>}</li>;
      })}
    </ul>
  );
}

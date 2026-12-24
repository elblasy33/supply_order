"use client";

import { useSyncExternalStore, useState } from "react";
import clsx from "clsx";
import { CalendarCheck, CheckCircle2, ListChecks, Loader2, RefreshCw, Truck, Wallet, WifiOff } from "lucide-react";
import { formatDate, today } from "@/lib/tz";
import { useT } from "@/lib/i18n/client";
import { DayTab } from "./day";
import { SaleScreen } from "./sale";
import { CollectScreen } from "./collect";
import { ReceiptScreen } from "./receipt";
import { DoneTab } from "./done";
import { CustodyTab } from "./custody";
import { usePack } from "./use-pack";

const hashOf = () => window.location.hash.slice(1);
const watch = (f: () => void) => { window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); };
/** The place inside the screen lives in the address, so the phone's back button goes one step back. */
export const goTo = (place: string) => { window.location.hash = place; };

const TABS = [["day", "اليوم", CalendarCheck], ["done", "العمليات", ListChecks], ["custody", "العهدة", Wallet]] as const;

export function VanApp({ user }: { user: number }) {
  const t = useT();
  const { pack, problem, loading, ready, refresh, entries } = usePack(user);
  const place = useSyncExternalStore(watch, hashOf, () => "");
  const [what, id] = place.split("/");
  const [filter, setFilter] = useState({ q: "", all: false }); // kept while a customer is served

  if (!pack) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <Truck className="mx-auto size-10 text-muted" />
        <h1 className="mt-3 text-lg font-extrabold">{t("وضع المندوب")}</h1>
        {loading ? <p className="mt-2 flex items-center justify-center gap-2 text-sm text-muted"><Loader2 className="size-4 animate-spin" /> {t("جارٍ تجهيز بيانات اليوم على الجهاز…")}</p>
          : <><p className="mt-2 text-sm text-bad" role="alert">{t(problem)}</p><button className="btn-secondary mt-4" onClick={() => void refresh()}><RefreshCw className="size-4" /> {t("إعادة المحاولة")}</button></>}
      </div>
    );
  }
  const customer = pack.customers.find((c) => c.id === Number(id));
  if (what === "sale" && customer) return <SaleScreen key={customer.id} pack={pack} customer={customer} />;
  if (what === "collect" && customer) return <CollectScreen key={customer.id} pack={pack} customer={customer} />;
  if (what === "receipt" && id) return <ReceiptScreen key={id} pack={pack} id={id} entries={entries} />;
  const tab = TABS.some(([k]) => k === what) ? what : "day";
  const stale = pack.day !== today();
  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-extrabold"><Truck className="size-5 shrink-0 text-brand-700" /> {pack.van.name}</h1>
          <p className="text-xs text-muted">{t("آخر تحديث")} <span className="num">{formatDate(pack.made_at, true)}</span></p>
        </div>
        <button className="btn-secondary" disabled={loading} onClick={() => void refresh()}><RefreshCw className={clsx("size-4", loading && "animate-spin")} /> {t("تحديث")}</button>
      </header>
      {problem && !loading && <p role="status" className="mb-3 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800"><WifiOff className="size-4 shrink-0" /> {t(problem)}</p>}
      {stale && !loading && <p role="alert" className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{t("هذه بيانات يوم {0}. حدّثها قبل أن تخرج.", { 0: formatDate(pack.day) })}</p>}
      <nav className="card mb-4 grid grid-cols-3 gap-1 p-1" aria-label={t("أقسام وضع المندوب")}>
        {TABS.map(([k, label, Icon]) => (
          <button key={k} type="button" aria-current={tab === k ? "page" : undefined} onClick={() => goTo(k)}
            className={clsx("flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold", tab === k ? "bg-brand-fill text-white" : "text-muted hover:bg-canvas")}><Icon className="size-4" /> {t(label)}</button>
        ))}
      </nav>
      {tab === "day" && <DayTab pack={pack} filter={filter} setFilter={setFilter} />}
      {tab === "done" && <DoneTab pack={pack} entries={entries} />}
      {tab === "custody" && <CustodyTab pack={pack} waiting={entries.some((e) => e.kind !== "count")} refresh={refresh} />}
      {ready !== null && <p className={clsx("mt-6 flex items-center justify-center gap-1.5 text-xs", ready ? "text-ok" : "text-muted")}>
        {ready ? <><CheckCircle2 className="size-4" /> {t("هذه الشاشة تفتح وتعمل بدون إنترنت على هذا الجهاز.")}</> : t("لتعمل هذه الشاشة بدون إنترنت: أغلق التطبيق وافتحه مرة واحدة وأنت متصل.")}</p>}
    </div>
  );
}

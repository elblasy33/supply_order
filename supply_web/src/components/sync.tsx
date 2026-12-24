"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CloudOff, CloudUpload, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { Badge, formatDate } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { claimDevice, forgetDevice } from "@/lib/offline/pages";
import { discard, flush, openOutbox, retry, setNet, useOutbox, type Entry } from "@/lib/offline/outbox";

/** Sends what is waiting on this device: when the app opens, when the network is back, and every half minute meanwhile. */
export function SyncAgent({ user }: { user: number }) {
  const { entries } = useOutbox();
  const waiting = entries.some((e) => e.state === "waiting");
  useEffect(() => {
    if (!("indexedDB" in window)) return;
    claimDevice(user).then(() => openOutbox(user)).then(flush).catch(() => { /* a private window without storage: the app works online only */ });
    const go = () => { if (!document.hidden && navigator.onLine) void flush(); };
    const gone = () => setNet("offline");
    window.addEventListener("online", go);
    window.addEventListener("offline", gone);
    document.addEventListener("visibilitychange", go);
    return () => { window.removeEventListener("online", go); window.removeEventListener("offline", gone); document.removeEventListener("visibilitychange", go); };
  }, [user]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void flush(), 30_000);
    return () => clearInterval(timer);
  }, [waiting]);
  return null;
}

const KIND = { sale: "بيع", collect: "تحصيل", visit: "زيارة", count: "عدّ إذن مخزن" } as const;

export function SyncBanner() {
  const t = useT();
  const { entries, net, sending } = useOutbox();
  const [open, setOpen] = useState(false);
  const failed = entries.filter((e) => e.state === "failed").length;
  if (entries.length === 0) return null;
  return (
    <div role="status" className={`no-print mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-2.5 text-sm font-semibold ${failed ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
      {sending ? <Loader2 className="size-4 animate-spin" /> : net === "ok" ? <CloudUpload className="size-4" /> : <CloudOff className="size-4" />}
      <span className="min-w-0 flex-1">
        {failed > 0 ? t("{0} عملية رفضها أودو وتحتاج مراجعتك", { 0: failed }) : t("{0} عملية محفوظة على الجهاز ولم تُرسل بعد", { 0: entries.length })}
        {net === "signed_out" && <> — <Link href="/login" className="underline">{t("سجّل الدخول لإرسالها")}</Link></>}
      </span>
      <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setOpen(true)}>{t("عرض")}</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title={t("عمليات لم تصل أودو بعد")}
        footer={<button className="btn-primary" disabled={sending} onClick={() => void flush()}><RefreshCw className={`size-4 ${sending ? "animate-spin" : ""}`} /> {t("إرسال الآن")}</button>}>
        <ul className="divide-y divide-line text-ink">{entries.map((e) => <Row key={e.key} entry={e} />)}</ul>
      </Dialog>
    </div>
  );
}

function Row({ entry: e }: { entry: Entry }) {
  const t = useT();
  const [sure, setSure] = useState(false);
  return (
    <li className="py-3 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0"><b>{t(KIND[e.kind])}</b> · {e.label}<span className="block text-xs font-normal text-muted"><span className="num">{formatDate(e.at, true)}</span></span></span>
        <Badge tone={e.state === "failed" ? "red" : "amber"}>{e.state === "failed" ? t("مرفوضة") : t("في الانتظار")}</Badge>
      </div>
      {e.error && <p className="mt-1 text-sm text-bad">{t(e.error)}</p>}
      {e.state === "failed" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn-secondary px-3 py-1.5" onClick={() => void retry(e.key)}><RefreshCw className="size-4" /> {t("إعادة المحاولة")}</button>
          {sure ? <button className="btn-danger px-3 py-1.5" onClick={() => void discard(e.key)}>{t("نعم، احذفها نهائياً")}</button>
            : <button className="btn-ghost px-3 py-1.5 text-bad" onClick={() => setSure(true)}><Trash2 className="size-4" /> {t("حذف")}</button>}
          {sure && <p className="w-full text-xs text-muted">{t("لن تُسجَّل في أودو. إن كانت البضاعة أو النقدية تحركت فعلاً فسجّلها بطريقة أخرى.")}</p>}
        </div>
      )}
    </li>
  );
}

/** Signing out clears what this device keeps, and says so when something was not sent yet. */
export function SignOutGuard({ action, children }: { action: () => Promise<void>; children: React.ReactNode }) {
  const t = useT();
  const { entries } = useOutbox();
  const form = useRef<HTMLFormElement>(null);
  const sure = useRef(false);
  const [ask, setAsk] = useState(false);
  return (
    <form ref={form} action={async () => { await forgetDevice().catch(() => {}); await action(); }}
      onSubmit={(e) => { if (entries.length && !sure.current) { e.preventDefault(); setAsk(true); } }}>
      <button data-leave className="btn-ghost px-2" aria-label={t("تسجيل الخروج")} title={t("تسجيل الخروج")}>{children}</button>
      <Dialog open={ask} onClose={() => setAsk(false)} title={t("لديك عمليات لم تُرسل")}
        footer={<><button type="button" className="btn-primary" onClick={() => setAsk(false)}>{t("البقاء حتى تُرسل")}</button>
          <button type="button" className="btn-secondary" onClick={() => { sure.current = true; setAsk(false); form.current?.requestSubmit(); }}>{t("الخروج على أي حال")}</button></>}>
        <p className="text-sm leading-7">{t("{0} عملية ما زالت على هذا الجهاز فقط. إن خرجت الآن ستبقى محفوظة عليه، ولن تُرسل إلا بعد أن تسجّل الدخول من نفس الجهاز بنفس الحساب.", { 0: entries.length })}</p>
      </Dialog>
    </form>
  );
}

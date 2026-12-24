"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { holding, onAsk, releaseAll, useHolding } from "@/lib/hold";
import { useT } from "@/lib/i18n/client";

/** Asks before unsaved work is lost: in-app links, the back button, `data-leave` buttons, reload and closing the tab. */
export function LeaveGuard() {
  const t = useT();
  const router = useRouter();
  const state = useHolding();
  const [next, setNext] = useState<{ go: () => void } | null>(null);
  // one extra history entry of the same page, so "back" can be answered before the page is gone
  const spare = useRef(false);
  const passing = useRef(false);

  const pushSpare = useCallback(() => {
    if (spare.current) return;
    window.history.pushState(window.history.state, "", window.location.href);
    spare.current = true;
  }, []);

  useEffect(() => { if (state === "dirty") pushSpare(); }, [state, pushSpare]);
  useEffect(() => { onAsk((go) => setNext({ go })); return () => onAsk(null); }, []);

  useEffect(() => {
    // on window and capturing: before React and Next see the click
    const click = (e: MouseEvent) => {
      if (passing.current || !holding() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>("a[href], [data-leave]") : null;
      if (!el) return;
      let go: () => void;
      if (el instanceof HTMLAnchorElement) {
        const url = new URL(el.href, window.location.href);
        if (el.target === "_blank" || el.hasAttribute("download") || url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
        if (url.pathname === window.location.pathname && url.search === window.location.search) return;
        go = () => router.push(url.pathname + url.search + url.hash);
      } else go = () => { passing.current = true; el.click(); passing.current = false; };
      e.preventDefault();
      e.stopPropagation();
      setNext({ go });
    };
    const back = () => {
      if (passing.current) { passing.current = false; return; }
      if (!spare.current) return;
      spare.current = false;
      const leaveNow = () => { passing.current = true; window.history.back(); };
      if (holding()) setNext({ go: leaveNow });
      else leaveNow(); // nothing to lose any more: the spare entry must not cost a second "back"
    };
    const unload = (e: BeforeUnloadEvent) => { if (holding()) e.preventDefault(); };
    window.addEventListener("click", click, true);
    window.addEventListener("popstate", back);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("click", click, true);
      window.removeEventListener("popstate", back);
      window.removeEventListener("beforeunload", unload);
    };
  }, [router]);

  const go = useCallback(() => {
    const target = next;
    setNext(null);
    releaseAll();
    target?.go();
  }, [next]);

  // only a request was on its way and it has finished: carry on without another click
  const settled = next !== null && state === null;
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(go, 0);
    return () => clearTimeout(timer);
  }, [settled, go]);

  function stay() {
    setNext(null);
    if (state === "dirty") pushSpare();
  }
  const dirty = state === "dirty";
  return (
    <Dialog open={next !== null && state !== null} onClose={stay} title={dirty ? t("لديك بيانات لم تُحفظ") : t("جارٍ إتمام العملية…")}
      footer={<><button className="btn-secondary" onClick={stay}>{t("البقاء في الصفحة")}</button>
        <button className={dirty ? "btn-danger" : "btn-secondary"} onClick={go}>{dirty ? t("المغادرة دون حفظ") : t("المغادرة الآن")}</button></>}>
      <p className="flex items-center gap-2 text-sm leading-7">{!dirty && <Loader2 className="size-4 shrink-0 animate-spin" />}
        {dirty ? t("ما أدخلته في هذه الصفحة سيضيع إن غادرتها الآن.") : t("سننتقل تلقائياً عند انتهائها.")}</p>
    </Dialog>
  );
}

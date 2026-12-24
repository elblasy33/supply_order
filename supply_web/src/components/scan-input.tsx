"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Barcode, Check, CircleSlash, Loader2 } from "lucide-react";
import type { ScanResult } from "@/components/camera-scanner";
import { feedback, unlockAudio } from "@/lib/scan/feedback";
import { useT } from "@/lib/i18n/client";

/**
 * The field a barcode gun types into. It is never disabled and never loses the focus: each code is taken at once
 * and waits its turn, so scanning faster than the network loses nothing and mixes no two codes.
 */
export function ScanInput({ onScan, label, placeholder, id, autoFocus }: {
  onScan: (code: string) => ScanResult | Promise<ScanResult>; label: string; placeholder: string; id?: string; autoFocus?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [waiting, setWaiting] = useState(0);
  const [last, setLast] = useState<ScanResult | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const handler = useRef(onScan);
  useEffect(() => { handler.current = onScan; }, [onScan]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);

  function submit() {
    const code = (ref.current?.value ?? value).trim(); // the DOM value: a gun can press Enter before React re-renders
    if (ref.current) ref.current.value = "";
    setValue("");
    if (!code) return;
    setWaiting((n) => n + 1);
    queue.current = queue.current.then(async () => {
      let r: ScanResult;
      try { r = await handler.current(code); } catch { r = { kind: "error", message: t("تعذّر تسجيل المسح: {0}", { 0: code }) }; }
      feedback(r.kind);
      setLast(r);
      setWaiting((n) => n - 1);
      // the next code sees the rows this one changed
      await new Promise((ok) => setTimeout(ok, 0));
    });
  }

  return (
    <div>
      <div className="relative">
        <Barcode className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input id={id} ref={ref} dir="ltr" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" aria-label={label} placeholder={placeholder}
          className="input pe-14 ps-9 font-mono text-base" value={value} onFocus={unlockAudio} onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} />
        {waiting > 0 && <span className="absolute end-3 top-1/2 flex -translate-y-1/2 items-center gap-1 text-xs text-muted">
          {waiting > 1 && <span className="num">{waiting}</span>}<Loader2 className="size-4 animate-spin" /></span>}
      </div>
      <div className="mt-1.5 min-h-5 text-sm" role="status" aria-live="polite">
        {last && <p className={clsx("flex items-center gap-1.5 font-semibold", last.kind === "ok" ? "text-ok" : last.kind === "error" ? "text-bad" : "text-warn")}>
          {last.kind === "ok" ? <Check className="size-4 shrink-0" /> : <CircleSlash className="size-4 shrink-0" />} {last.message}</p>}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n/client";

export function Dialog({
  open, onClose, title, children, footer, wide,
}: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // once something was typed, only the buttons close it: a stray tap outside or Escape must not throw the entries away
  const touched = useRef(false);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    touched.current = false;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onClose={() => { if (open && !ref.current?.open) onClose(); }} // the event comes late: it may have been opened again since
      onCancel={(e) => { if (touched.current && e.target === ref.current) e.preventDefault(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && touched.current) e.preventDefault(); }} // Chrome closes on a second Escape whatever onCancel says
      onInput={() => { touched.current = true; }}
      onClick={(e) => { if (e.target === ref.current && !touched.current) onClose(); }}
      className={`m-auto w-[min(94vw,${wide ? "44rem" : "30rem"})] rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/40`}
      style={{ width: `min(94vw, ${wide ? "44rem" : "30rem"})` }}
    >
      {open && (
        <div>
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 id={heading} className="font-extrabold">{title}</h2>
            <button type="button" className="btn-ghost px-2" aria-label={t("إغلاق")} onClick={onClose}><X className="size-5" /></button>
          </div>
          <div className="max-h-[70dvh] overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-canvas/50 px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

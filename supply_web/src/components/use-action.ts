"use client";

import { useCallback, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "./toast";
import type { ActionResult } from "@/lib/guard";
import { hold } from "@/lib/hold";

/** The call never came back: no network, or the app was updated since this screen was opened. Anything else is a bug and is shown as one. */
function lost<T>(e: unknown): ActionResult<T> {
  if (e instanceof Error && /server action/i.test(e.message)) return { ok: false, code: "stale", error: "صدر إصدار جديد من التطبيق. أعد تحميل الصفحة ثم حاول مجدداً." };
  if (!navigator.onLine || e instanceof TypeError) return { ok: false, code: "unreachable", error: "لا يوجد اتصال بالإنترنت. لم يُنفَّذ شيء، حاول مجدداً عند عودته." };
  throw e;
}

/**
 * Runs a server action once per user intent: the idempotency key is made when the intent starts
 * and reused if the same call is repeated (double click, retry), so Odoo does the work once.
 */
export function useAction() {
  const router = useRouter();
  const { push } = useToast();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState(false);
  const keys = useRef(new Map<string, string>());

  const run = useCallback(
    async <T,>(
      intent: string,
      call: (key: string) => Promise<ActionResult<T>>,
      /** `quiet`: failure codes the caller answers itself, without a message here */
      opts: { success?: string; refresh?: boolean; quiet?: string[] } = {},
    ): Promise<ActionResult<T>> => {
      let k = keys.current.get(intent);
      if (!k) {
        k = crypto.randomUUID();
        keys.current.set(intent, k);
      }
      setBusy(true);
      const release = hold("running"); // leaving now would hide whether it worked
      try {
        const res = await call(k).catch(lost<T>);
        if (res.ok) {
          keys.current.delete(intent); // done: the next click is a new intent
          if (opts.success) push("ok", opts.success);
          if (opts.refresh !== false) start(() => router.refresh());
        } else {
          if (res.code !== "unreachable" && res.code !== "server_error") keys.current.delete(intent);
          else window.dispatchEvent(new Event("odoo-status-refresh")); // update the connection indicator at once
          if (!opts.quiet?.includes(res.code)) push("error", res.error);
        }
        return res;
      } finally {
        release();
        setBusy(false);
      }
    },
    [push, router],
  );

  return { run, busy: busy || pending };
}

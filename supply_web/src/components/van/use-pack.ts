import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActionResult } from "@/lib/guard";
import { onSent, setNet, useOutbox, type Entry } from "@/lib/offline/outbox";
import { claimDevice, keepPage, offlineReady } from "@/lib/offline/pages";
import { kvDelete, kvGet, kvKeys, kvSet } from "@/lib/offline/store";
import { loadDetector } from "@/lib/scan/camera";
import { withPending, type VanPack } from "@/lib/van";

/** `asked`: this device's time when the pack was requested. What Odoo confirmed after that moment may not be in it. */
type Kept = VanPack & { asked?: number };
type Sent = Entry & { sent: number };

/** What the phone keeps for the day: shown at once from the device, refreshed when there is a network, and after each operation is sent. */
export function usePack(user: number) {
  const [pack, setPack] = useState<Kept | null>(null);
  const [sent, setSent] = useState<Sent[]>([]); // confirmed by Odoo, but not in the pack yet: it still counts as done on this device
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState<boolean | null>(null);
  const { entries } = useOutbox();
  const newest = useRef(0);
  const kept = useRef(false); // the list of an earlier visit was read; only then may it be written over
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const refresh = useCallback(async () => {
    setLoading(true);
    const asked = Date.now();
    try {
      const res = await fetch("/api/van/pack", { cache: "no-store", signal: AbortSignal.timeout(60_000) });
      if (res.status === 401) { setNet("signed_out"); setProblem("انتهت الجلسة. سجّل الدخول لتحديث البيانات."); return; }
      const body = (await res.json()) as ActionResult<VanPack>;
      if (body.ok) {
        if (asked < newest.current) return; // a later request was answered first
        newest.current = asked;
        const fresh: Kept = { ...body.data, asked };
        setPack(fresh); setProblem("");
        setSent((all) => all.filter((e) => e.sent >= asked));
        await kvSet("van", fresh).catch(() => {});
      }
      else setProblem(body.error);
    } catch { setProblem("لا يوجد اتصال: تعمل على آخر بيانات محفوظة."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [saved, before] = await claimDevice(user).then(() => Promise.all([kvGet<Kept>("van"), kvGet<Sent[]>("van:sent")])).catch(() => []);
      if (live && before) setSent((now) => [...before.filter((e) => !now.some((x) => x.key === e.key)), ...now]);
      if (live && saved) setPack((p) => p ?? saved);
      kept.current = true;
      await refresh();
      if (!live) return;
      await loadDetector().catch(() => {}); // the camera's decoder too, before the page's files are kept
      await keepPage("/van");
      if (live) setReady(await offlineReady("/van"));
      const old = Date.now() - 30 * 864e5;
      for (const k of await kvKeys().catch(() => [])) if (k.startsWith("receipt:") && Date.parse((await kvGet<{ at: string }>(k))?.at ?? "") < old) await kvDelete(k);
    })();
    const back = () => void refresh();
    window.addEventListener("online", back);
    // several operations arrive together after a while without a network: one refresh for all of them
    const off = onSent(({ entry }) => { if (entry.kind !== "count") { clearTimeout(timer.current); timer.current = setTimeout(back, 600); } });
    return () => { live = false; window.removeEventListener("online", back); off(); clearTimeout(timer.current); };
  }, [user, refresh]);

  useEffect(() => onSent(({ entry }) => { if (entry.kind !== "count") setSent((s) => [...s, { ...entry, sent: Date.now() }]); }), []);
  useEffect(() => { if (kept.current) void kvSet("van:sent", sent).catch(() => {}); }, [sent]); // the page may close before the refresh
  const known = useMemo(() => new Set(pack?.today.map((v) => v.key)), [pack]);
  const now = useMemo(() => {
    if (!pack) return null;
    const later = sent.filter((e) => !known.has(e.key) && e.sent >= (pack.asked ?? 0));
    return withPending(pack, [...later, ...entries.filter((e) => !later.some((x) => x.key === e.key))]);
  }, [pack, entries, sent, known]);
  return { pack: now, problem, loading, ready, refresh, entries };
}

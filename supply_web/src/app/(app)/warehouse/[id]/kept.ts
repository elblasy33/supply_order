import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CountLine } from "@/app/actions/warehouse";
import { useToast } from "@/components/toast";
import { useT } from "@/lib/i18n/client";
import { discard, enqueue, onSent, useOutbox } from "@/lib/offline/outbox";
import { dropPage, keepPage } from "@/lib/offline/pages";
import { kvDelete, kvGet, kvSet } from "@/lib/offline/store";
import type { SyncPayload } from "@/lib/van";
import type { Picking } from "@/lib/types";

type Row = { moveId: number; tracked: boolean; qty: string; entries: { lot: string; qty: string }[] };

/**
 * A count that no dead battery, closed tab or lost network can take away: the screen itself is kept on the device, every
 * change is written there, and saving without a network queues the count until there is one.
 */
export function useKeptCount({ picking, rows, dirty, editable, restore }: {
  picking: Picking; rows: Row[]; dirty: boolean; editable: boolean; restore: (rows: Row[]) => void;
}) {
  const t = useT();
  const router = useRouter();
  const { push } = useToast();
  const { entries } = useOutbox();
  const key = `count:${picking.id}`, path = `/warehouse/${picking.id}`;
  const [loaded, setLoaded] = useState(false);
  const mine = entries.filter((e) => e.kind === "count" && (e.payload as SyncPayload["count"]).id === picking.id);
  // counted more after it was queued: that part is not on its way yet
  const [sentRows, setSentRows] = useState<string | null>(null);
  const queued = mine.length > 0 && (sentRows === null || sentRows === JSON.stringify(rows));
  const latest = useRef({ dirty, queued: mine.length > 0, restore });
  useEffect(() => { latest.current = { dirty, queued: mine.length > 0, restore }; });

  useEffect(() => {
    if (!editable) { void dropPage(path); void kvDelete(key).catch(() => {}); return; }
    let live = true;
    void keepPage(path);
    kvGet<Row[]>(key).then((saved) => {
      if (!live) return;
      if (saved?.length) { latest.current.restore(saved); push("info", t("استعدنا عدّاً لم يكتمل حفظه، كان محفوظاً على هذا الجهاز.")); }
      setLoaded(true);
    }).catch(() => {});
    return () => {
      live = false;
      // left inside the app after being asked: the count was given up. A reload or a dead battery never comes here.
      if (latest.current.dirty && !latest.current.queued) void kvDelete(key).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, path, editable]);

  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => void (dirty ? kvSet(key, rows) : kvDelete(key)).catch(() => {}), 150);
    return () => clearTimeout(timer);
  }, [loaded, dirty, rows, key]);

  useEffect(() => onSent(({ entry }) => {
    if (entry.kind === "count" && (entry.payload as SyncPayload["count"]).id === picking.id) { push("ok", t("أُرسل العدّ إلى أودو.")); router.refresh(); }
  }), [picking.id, push, router, t]);

  const queue = useCallback(async (lines: CountLine[]) => {
    for (const old of mine) await discard(old.key); // the new count holds everything the earlier one did
    setSentRows(JSON.stringify(rows));
    await enqueue("count", picking.name, { id: picking.id, name: picking.name, lines: lines.map((l) => ({ ...l, entries: l.entries?.map(({ quantity, lot_name }) => ({ quantity, lot_name })) })) });
    push("info", t("لا يوجد اتصال: العدّ محفوظ على الجهاز وسيُرسل وحده."));
  }, [mine, rows, picking.id, picking.name, push, t]);

  return { queued, queue };
}

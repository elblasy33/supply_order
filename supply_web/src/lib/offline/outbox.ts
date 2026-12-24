import { useSyncExternalStore } from "react";
import type { ActionResult } from "@/lib/guard";
import type { SyncKind, SyncPayload } from "@/lib/van";
import { boxAll, boxDelete, boxPut } from "./store";

/**
 * What was done on this device and Odoo does not have yet. Each entry keeps its own key from the moment it is made, so
 * sending it twice does the work once. `failed`: Odoo refused it, somebody has to look; `waiting`: it goes by itself.
 */
export type Entry<K extends SyncKind = SyncKind> = {
  key: string; user: number; kind: K; label: string; payload: SyncPayload[K]; at: string; state: "waiting" | "failed"; error?: string;
};
export type Sent = { entry: Entry; data: unknown };
export type Net = "ok" | "offline" | "signed_out";
type Snapshot = { entries: Entry[]; net: Net; sending: boolean };

const EMPTY: Snapshot = { entries: [], net: "ok", sending: false };
let state = EMPTY;
let me = 0;
const watchers = new Set<() => void>();
const listeners = new Set<(sent: Sent) => void>();
const set = (part: Partial<Snapshot>) => { state = { ...state, ...part }; watchers.forEach((f) => f()); };
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("supply-outbox"); // other tabs of the app

async function reload() {
  const all = await boxAll<Entry>();
  set({ entries: all.filter((e) => e.user === me).sort((a, b) => a.at.localeCompare(b.at)) });
}
async function changed() { await reload(); channel?.postMessage("changed"); }

/** The signed-in user: entries of anybody else who used this device stay where they are until that person is back. */
export async function openOutbox(user: number) {
  me = user;
  if (channel) channel.onmessage = () => void reload();
  await reload();
}
export function useOutbox() {
  return useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, () => state, () => EMPTY);
}
export const onSent = (f: (sent: Sent) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Kept on the device first, sent second: whatever happens to the network, it is not lost. */
export async function enqueue<K extends SyncKind>(kind: K, label: string, payload: SyncPayload[K], key = crypto.randomUUID() as string) {
  const entry: Entry<K> = { key, user: me, kind, label, payload, at: new Date().toISOString(), state: "waiting" };
  await boxPut(entry);
  await changed();
  void flush();
  return entry;
}
export async function retry(key: string) {
  const entry = state.entries.find((e) => e.key === key);
  if (!entry) return;
  await boxPut({ ...entry, state: "waiting", error: undefined });
  await changed();
  await flush();
}
export async function discard(key: string) { await boxDelete(key); await changed(); }

/** One request of the sync route; "offline" and "signed_out" say it never reached Odoo. */
export async function post(kind: SyncKind | "close", key: string, at: string, payload: unknown): Promise<ActionResult<unknown> | "offline" | "signed_out"> {
  let res: Response;
  try {
    res = await fetch("/api/sync", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, key, at, user: me, payload }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch { return "offline"; }
  if (res.status === 401) return "signed_out";
  if (!res.ok) return res.status === 400 || res.status === 413 ? { ok: false, code: "validation_error", error: "بيانات غير صالحة." } : "offline";
  try { return (await res.json()) as ActionResult<unknown>; } catch { return "offline"; }
}

let running: Promise<void> | null = null;
let again = false;
/** Sends what waits, oldest first, one at a time and from one tab only. */
export function flush(): Promise<void> {
  if (running) { again = true; return running; }
  const work = async () => {
    set({ sending: true });
    try {
      do {
        again = false;
        await reload();
        for (const entry of state.entries.filter((e) => e.state === "waiting")) {
          const res = await post(entry.kind, entry.key, entry.at, entry.payload);
          if (res === "offline" || res === "signed_out") { set({ net: res }); return; }
          if (res.ok) {
            await boxDelete(entry.key);
            listeners.forEach((f) => f({ entry, data: res.data }));
          } else if (res.code === "unreachable" || res.code === "unauthorized") { set({ net: "offline" }); return; } // Odoo is away, not the entry's fault
          else if (res.code === "server_error" || (res.code === "conflict" && entry.kind !== "count")) continue; // stays, and is tried again later
          else await boxPut({ ...entry, state: "failed", error: res.error });
          set({ net: "ok" });
          await changed();
        }
      } while (again);
      if (navigator.onLine && !state.entries.some((e) => e.state === "waiting")) set({ net: "ok" });
    } finally { set({ sending: false }); }
  };
  const locked = () => (navigator.locks ? navigator.locks.request("supply-outbox", work) : work());
  running = Promise.resolve(locked()).then(() => undefined).catch(() => undefined).finally(() => { running = null; });
  return running;
}
export const setNet = (net: Net) => { if (state.net !== net) set({ net }); };

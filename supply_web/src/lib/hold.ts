"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * What would be lost by leaving the page now: "dirty" = typed and not saved, "running" = a request on its way.
 * Screens hold, `LeaveGuard` asks before a link, the back button, sign-out or closing the tab takes the user away.
 */
export type Hold = "dirty" | "running";
const held = new Map<symbol, Hold>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((f) => f());
let state: Hold | null = null;
const compute = () => { const kinds = [...held.values()]; state = kinds.includes("dirty") ? "dirty" : kinds.length ? "running" : null; changed(); };

export function hold(kind: Hold): () => void {
  const id = Symbol();
  held.set(id, kind);
  compute();
  return () => { if (held.delete(id)) compute(); };
}
export const holding = () => state;
export function releaseAll() { held.clear(); compute(); }

export function useHold(active: boolean, kind: Hold = "dirty") {
  useEffect(() => (active ? hold(kind) : undefined), [active, kind]);
}
export function useHolding() {
  return useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, holding, () => null);
}

let ask: ((go: () => void) => void) | null = null;
export const onAsk = (f: typeof ask) => { ask = f; };
/** Runs `go` now, or after the user agrees to lose what is not saved. */
export function leave(go: () => void) {
  if (state === "dirty" && ask) ask(go);
  else go();
}

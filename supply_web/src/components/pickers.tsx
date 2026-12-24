"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { lookup } from "@/app/actions/orders";
import type { LookupPartner, LookupProduct } from "@/lib/types";
import { money } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

type Kind = "product" | "partner";

/**
 * Search against Odoo (products by name in any language, code or barcode; partners by name, ref, phone).
 * The list opens as soon as the field gets focus (first items), then narrows as the user types.
 */
function Picker<T extends { id: number; name: string }>({
  kind, placeholder, onPick, render, autoFocus, clearOnPick, initial, role, partnerId, warehouseId,
}: {
  kind: Kind; placeholder: string; onPick: (item: T) => void; render: (item: T) => React.ReactNode;
  autoFocus?: boolean; clearOnPick?: boolean; initial?: string; role?: "customer" | "vendor"; partnerId?: number; warehouseId?: number;
}) {
  const t = useT();
  const [q, setQ] = useState(initial ?? "");
  const [items, setItems] = useState<T[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState(0);
  const [picked, setPicked] = useState(initial ?? "");
  const seq = useRef(0);
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const listId = useId();
  const [focused, setFocused] = useState(false);
  // after a pick the list stays closed until the user types or clicks the field again
  const [rested, setRested] = useState(false);
  const showingPick = picked !== "" && q === picked; // the chosen item's name is in the field
  const searching = focused && !showingPick && !rested;
  const shown = searching ? items : [];

  useEffect(() => {
    if (!focused || showingPick || rested) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setLoading(true);
      const res = await lookup(kind, q.trim(), role, { partnerId, warehouseId });
      if (mine !== seq.current) return;
      setLoading(false);
      if (res.ok) {
        setItems(res.data as unknown as T[]);
        setError("");
        setCursor(0);
        setOpen(true);
      } else setError(res.error);
    }, q.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, kind, showingPick, focused, role, rested, partnerId, warehouseId]);

  function choose(item: T) {
    setPicked(clearOnPick ? "" : item.name);
    setQ(clearOnPick ? "" : item.name);
    setItems([]);
    setOpen(false);
    setRested(true);
    onPick(item);
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input
        className="input ps-9 pe-9"
        value={q}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => { setQ(e.target.value); setRested(false); setOpen(true); }}
        onMouseDown={() => { if (rested) { setRested(false); setOpen(true); } }}
        onFocus={(e) => {
          clearTimeout(blurTimer.current); // a quick blur → focus must not close the list afterwards
          setFocused(true); setRested(false); setOpen(true);
          if (q && q === picked) { setPicked(""); e.currentTarget.select(); }
        }}
        onBlur={() => { blurTimer.current = setTimeout(() => { setOpen(false); setFocused(false); }, 150); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, shown.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
          else if (e.key === "Enter" && open && shown[cursor]) { e.preventDefault(); choose(shown[cursor]); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {loading && <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted" />}
      {open && (shown.length > 0 || error) && (
        <ul id={listId} role="listbox" className="card absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto p-1 shadow-lg">
          {error && <li className="px-3 py-2 text-sm text-bad">{error}</li>}
          {shown.map((item, i) => (
            <li key={item.id} role="option" aria-selected={i === cursor}
              onMouseDown={(e) => { e.preventDefault(); choose(item); }}
              onMouseEnter={() => setCursor(i)}
              className={`cursor-pointer rounded-lg px-3 py-2 text-sm ${i === cursor ? "bg-brand-50" : ""}`}>
              {render(item)}
            </li>
          ))}
        </ul>
      )}
      {open && !loading && !error && searching && shown.length === 0 && (
        <div className="card absolute inset-x-0 top-full z-20 mt-1 px-3 py-3 text-sm text-muted">{t("لا نتائج")}</div>
      )}
    </div>
  );
}

export function ProductPicker(props: { onPick: (p: LookupProduct) => void; autoFocus?: boolean; clearOnPick?: boolean; placeholder?: string; initial?: string; role?: "customer" | "vendor";
  /** price for this partner, stock of this warehouse; `priceKey` shows the price in the list */
  partnerId?: number; warehouseId?: number; priceKey?: "sale_price" | "cost";
}) {
  const t = useT();
  return (
    <Picker<LookupProduct>
      kind="product"
      placeholder={props.placeholder ?? t("ابحث عن صنف بالاسم أو الكود أو الباركود…")}
      onPick={props.onPick}
      autoFocus={props.autoFocus}
      clearOnPick={props.clearOnPick}
      initial={props.initial}
      role={props.role}
      partnerId={props.partnerId}
      warehouseId={props.warehouseId}
      render={(p) => (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="font-semibold">{p.name}</span>
            {props.warehouseId && p.storable !== false && typeof p.available === "number" && (
              <span className={`block text-xs ${p.available > 0 ? "text-ok" : "text-bad"}`}>{t("المتاح")} <span className="num">{p.available}</span> {p.uom}</span>)}
          </span>
          <span className="shrink-0 text-end text-xs text-muted">
            <span className="num">{p.code || p.barcode}{p.uom ? ` · ${p.uom}` : ""}</span>
            {props.priceKey && <b className="num block text-ink">{money.format(p[props.priceKey])}</b>}
          </span>
        </div>
      )}
    />
  );
}

export function PartnerPicker(props: { onPick: (p: LookupPartner) => void; placeholder?: string; role?: "customer" | "vendor" }) {
  const t = useT();
  return (
    <Picker<LookupPartner>
      kind="partner"
      placeholder={props.placeholder ?? t("ابحث عن عميل أو مورد…")}
      onPick={props.onPick}
      role={props.role}
      render={(p) => (
        <div className="flex items-center justify-between gap-3">
          <span className="font-semibold">{p.name}</span>
          <span className="num text-xs text-muted">{p.ref || p.phone}</span>
        </div>
      )}
    />
  );
}

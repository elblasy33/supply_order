"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Info, Loader2, Receipt } from "lucide-react";
import { productInsight } from "@/app/actions/orders";
import { Dialog } from "@/components/dialog";
import { formatDate, money, Num } from "@/components/ui";
import type { HistoryRow, ProductInsight, Uom } from "@/lib/types";
import { useT } from "@/lib/i18n/client";

/** Price of one ``to`` unit when one ``from`` unit costs ``price`` (ratios are in the item's own unit). */
export function convertPrice(price: number, from: Uom | undefined, to: Uom | undefined) {
  if (!from || !to || !from.ratio) return price;
  return Math.round((price / from.ratio) * to.ratio * 10000) / 10000;
}

/** A price field left empty or negative (an empty one used to be saved as zero). */
export const badPrice = (price: string) => price.trim() === "" || !(Number(price) >= 0);

/** Under a price field: what is wrong with it, or a zero nobody should miss. */
export function PriceNote({ price }: { price: string }) {
  const t = useT();
  if (badPrice(price)) return <p className="mt-1 text-xs font-semibold text-bad">{t("اكتب السعر")}</p>;
  return Number(price) === 0 ? <p className="mt-1 text-xs font-semibold text-warn">{t("السعر صفر")}</p> : null;
}

/** What is about to be confirmed, in one glance. */
export function OrderBrief({ partner, lines, total, currency, warehouse }: { partner: string; lines: number; total: number | null; currency: string; warehouse?: string }) {
  const t = useT();
  const row = (label: string, value: React.ReactNode) => <div className="flex justify-between gap-4"><dt className="text-muted">{label}</dt><dd className="text-end font-bold">{value}</dd></div>;
  return (
    <dl className="mt-3 space-y-1.5 rounded-xl bg-canvas/70 p-3 text-sm">
      {row(t("الشريك"), partner)}{warehouse && row(t("المخزن"), warehouse)}{row(t("عدد الأصناف"), <span className="num">{lines}</span>)}
      {total !== null && row(t("الإجمالي"), <><span className="num">{money.format(total)}</span> <span className="text-xs text-muted">{currency}</span></>)}
    </dl>
  );
}

/** Unit picker for a line: the units set on the item in Odoo. */
export function UnitSelect({ uoms, value, onChange, label, className }: {
  uoms?: Uom[]; value: number | undefined; onChange: (u: Uom) => void; label: string; className?: string;
}) {
  const list = uoms ?? [];
  if (list.length <= 1) return <span className={clsx("grow-cell text-xs text-muted", className)}>{list[0]?.name ?? ""}</span>;
  return (
    <select aria-label={label} className={clsx("input py-1.5 text-sm", className)} value={value}
      onChange={(e) => { const u = list.find((x) => x.id === Number(e.target.value)); if (u) onChange(u); }}>
      {list.map((u) => <option key={u.id} value={u.id}>{u.name}{u.ratio !== 1 ? ` (${+u.ratio.toFixed(4)})` : ""}</option>)}
    </select>
  );
}

/** "More info": cost, list price, stock, vendor prices and the last purchase/sale prices of an item. */
export function InsightButton({ productId, partnerId, compact }: { productId: number; partnerId?: number; compact?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={compact ? "btn-ghost px-2 py-1.5" : "btn-secondary px-3 py-1.5 text-xs"}
        aria-label={t("مزيد من المعلومات")} title={t("مزيد من المعلومات")} onClick={() => setOpen(true)}>
        <Info className="size-4" />{!compact && t("مزيد من المعلومات")}
      </button>
      {open && <InsightDialog productId={productId} partnerId={partnerId} onClose={() => setOpen(false)} />}
    </>
  );
}

function InsightDialog({ productId, partnerId, onClose }: { productId: number; partnerId?: number; onClose: () => void }) {
  const t = useT();
  const [data, setData] = useState<ProductInsight | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    productInsight(productId, partnerId).then((r) => {
      if (!live) return;
      if (r.ok) setData(r.data); else setError(r.error);
    });
    return () => { live = false; };
  }, [productId, partnerId]);

  const stat = (label: string, value: React.ReactNode) => (
    <div className="rounded-xl bg-canvas/70 px-3 py-2"><p className="text-xs text-muted">{label}</p><p className="text-lg font-extrabold">{value}</p></div>
  );
  return (
    <Dialog open onClose={onClose} wide title={data ? `${t("مزيد من المعلومات")} — ${data.product.name}` : t("مزيد من المعلومات")}>
      {!data && !error && <p className="flex items-center gap-2 py-8 text-sm text-muted"><Loader2 className="size-4 animate-spin" /> {t("جارٍ التحميل…")}</p>}
      {error && <p className="py-6 text-sm text-bad">{t(error)}</p>}
      {data && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {!data.hidden.cost && stat(t("التكلفة"), <><Num v={data.cost ?? 0} dec /> <span className="text-xs text-muted">{data.currency}</span></>)}
            {!data.hidden.sale && stat(t("سعر البيع"), <><Num v={data.sale_price ?? 0} dec /> <span className="text-xs text-muted">{data.currency}</span></>)}
            {stat(t("المتاح"), <><Num v={data.on_hand} /> <span className="text-xs text-muted">{data.product.uom}</span></>)}
            {stat(t("المتوقع"), <Num v={data.forecast} />)}
          </div>
          {!data.hidden.cost && (
            <>
              <History title={t("أسعار الشراء السابقة")} rows={data.purchase_history} empty={t("لم يُشترَ هذا الصنف بعد.")} who={t("المورد")} />
              {data.vendor_prices.length > 0 && (
                <section>
                  <h3 className="mb-2 flex items-center gap-1.5 text-sm font-extrabold"><Receipt className="size-4" /> {t("أسعار الموردين المسجّلة")}</h3>
                  <div className="overflow-x-auto"><table className="stack w-full">
                    <thead className="bg-canvas/60"><tr><th className="th">{t("المورد")}</th><th className="th">{t("السعر")}</th><th className="th">{t("أقل كمية")}</th><th className="th">{t("مدة التوريد")}</th></tr></thead>
                    <tbody className="divide-y divide-line">{data.vendor_prices.map((v, i) => (
                      <tr key={i}><td className="td font-bold">{v.partner.name}</td><td className="td" data-l={t("السعر")}><Num v={v.price} dec /> <span className="text-xs text-muted">{v.currency}</span></td>
                        <td className="td" data-l={t("أقل كمية")}><Num v={v.min_qty} /></td><td className="td" data-l={t("مدة التوريد")}>{v.delay} {t("يوم")}</td></tr>))}</tbody></table></div>
                </section>
              )}
            </>
          )}
          {!data.hidden.sale && <History title={t("أسعار البيع السابقة")} rows={data.sale_history} empty={t("لم يُبَع هذا الصنف بعد.")} who={t("العميل")} />}
        </div>
      )}
    </Dialog>
  );
}

function History({ title, rows, empty, who }: { title: string; rows: HistoryRow[]; empty: string; who: string }) {
  const t = useT();
  return (
    <section>
      <h3 className="mb-2 text-sm font-extrabold">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-muted">{empty}</p> : (
        <div className="overflow-x-auto"><table className="stack w-full">
          <thead className="bg-canvas/60"><tr><th className="th">{t("التاريخ")}</th><th className="th">{who}</th><th className="th">{t("الأمر")}</th>
            <th className="th">{t("الكمية")}</th><th className="th">{t("السعر")}</th></tr></thead>
          <tbody className="divide-y divide-line">{rows.map((r, i) => (
            <tr key={i} className={clsx(r.same_partner && "bg-brand-50/50")}>
              <td className="td text-muted">{formatDate(r.date)}</td><td className="td font-bold" data-l={who}>{r.partner.name}</td><td className="td" data-l={t("الأمر")}>{r.order.name}</td>
              <td className="td" data-l={t("الكمية")}><Num v={r.quantity} /> <span className="text-xs text-muted">{r.uom}</span></td>
              <td className="td font-semibold" data-l={t("السعر")}><span className="num">{money.format(r.price_unit)}</span>{r.discount > 0 && <span className="text-xs text-muted"> −{r.discount}%</span>} <span className="text-xs text-muted">{r.currency}</span></td>
            </tr>))}</tbody></table></div>
      )}
    </section>
  );
}

/** On/off switch used for "with taxes". */
export function Switch({ checked, onChange, label, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hint?: string }) {
  return (
    <label className={clsx("flex cursor-pointer items-center gap-3", disabled && "cursor-not-allowed opacity-60")}>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
        onClick={() => onChange(!checked)} className="inline-flex h-10 w-12 shrink-0 items-center justify-center rounded-full">
        <span className={clsx("relative inline-flex h-6 w-11 items-center rounded-full transition", checked ? "bg-brand-500" : "bg-slate-300")}>
          <span className={clsx("inline-block size-5 rounded-full bg-white shadow transition", checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5")} />
        </span>
      </button>
      <span className="text-sm"><b>{label}</b>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );
}

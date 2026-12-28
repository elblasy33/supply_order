"use client";

import Link from "next/link";
import { useState } from "react";
import clsx from "clsx";
import { ArrowDownToLine, ArrowLeftRight, ClipboardList, PackageCheck, PackageMinus, PackagePlus, Plus, Receipt, ShoppingBag, ShoppingCart, Undo2 } from "lucide-react";
import { useCan } from "@/components/can";
import { Dialog } from "@/components/dialog";
import { useT } from "@/lib/i18n/client";

/** Each way to record something, said by when it is the right one. */
const NEW = [
  { href: "/orders/new", perm: "orders.create", icon: ClipboardList, label: "أمر توريد", when: "عميل أو مورد أرسل طلباً يُنفَّذ على مراحل: كميات قد تتغير، وتسليم جزئي، وفاتورة بما نُفِّذ فعلاً." },
  { href: "/sales/new", perm: "sales.edit", icon: ShoppingBag, label: "أمر بيع", when: "بيع عادي: عرض سعر ثم تأكيد ثم تسليم وفاتورة." },
  { href: "/pre-deliveries/new", perm: "predelivery.edit", icon: PackageCheck, label: "تسليم مسبق", when: "البضاعة خرجت للعميل بالفعل: اعتماد واحد ينشئ الأمر والتسليم والفاتورة والدفعة." },
  { href: "/purchases/new", perm: "purchases.edit", icon: ShoppingCart, label: "أمر شراء", when: "شراء عادي من مورد: طلب ثم استلام ثم فاتورة." },
  { href: "/pre-receipts/new", perm: "prereceipt.edit", icon: PackagePlus, label: "استلام مسبق", when: "بضاعة المورد وصلت بالفعل: اعتماد واحد ينشئ كل المستندات." },
  { href: "/sales-returns/new", perm: "salesreturn.edit", icon: Undo2, label: "مرتجع مبيعات", when: "عميل أرجع بضاعة: تدخل المخزن ويقل حسابه، من فاتورة سابقة أو من غيرها." },
  { href: "/purchase-returns/new", perm: "purchasereturn.edit", icon: PackageMinus, label: "مردود مشتريات", when: "بضاعة ترجع للمورد: تخرج من المخزن ويقل حسابه." },
  { href: "/warehouse/transfer", perm: "warehouse.transfer", icon: ArrowLeftRight, label: "تحويل بين المخازن", when: "نقل بضاعة من مخزن لآخر، مثل تحميل سيارة المندوب." },
  { href: "/cash?new=receipt", perm: "cash.receive", icon: ArrowDownToLine, label: "قبض نقدية", when: "تحصيل مبلغ من عميل على حسابه." },
  { href: "/expenses", perm: "expenses.create", icon: Receipt, label: "مصروف", when: "صرف مبلغ على الشركة من خزينة." },
];

export function NewMenu({ compact = false, className }: { compact?: boolean; className?: string }) {
  const t = useT();
  const can = useCan();
  const [open, setOpen] = useState(false);
  const items = NEW.filter((n) => can.has(n.perm));
  if (items.length === 0) return null;
  return (
    <>
      <button type="button" className={clsx("btn-primary", compact && "size-10 shrink-0 px-0", className)} aria-label={t("عملية جديدة")} title={t("عملية جديدة")} onClick={() => setOpen(true)}>
        <Plus className="size-5" />{!compact && t("عملية جديدة")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title={t("ماذا تريد أن تسجّل؟")}>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {items.map(({ href, icon: Icon, label, when }) => (
            <li key={href}>
              <Link href={href} onClick={() => setOpen(false)} className="flex h-full items-start gap-3 rounded-xl border border-line p-3 transition hover:border-brand-500 hover:bg-brand-50">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon className="size-5" /></span>
                <span><b className="block">{t(label)}</b><span className="text-xs leading-5 text-muted">{t(when)}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}

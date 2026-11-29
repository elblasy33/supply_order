import type { TradeKind } from "@/lib/types";

export const TRADE = {
  sale: { title: "أوامر البيع", one: "أمر بيع", newTitle: "أمر بيع جديد", partner: "العميل", partnerPh: "ابحث عن عميل…", ref: "مرجع العميل", base: "/sales", perm: "sales", priceKey: "sale_price", role: "customer" },
  purchase: { title: "أوامر الشراء", one: "أمر شراء", newTitle: "أمر شراء جديد", partner: "المورد", partnerPh: "ابحث عن مورد…", ref: "مرجع المورد", base: "/purchases", perm: "purchases", priceKey: "cost", role: "vendor" },
} as const satisfies Record<TradeKind, unknown>;

export const TRADE_STATE: Record<string, string> = {
  draft: "عرض سعر", sent: "عرض سعر مُرسل", sale: "مؤكد", purchase: "مؤكد", "to approve": "بانتظار الموافقة", cancel: "ملغي", done: "مقفل",
};
export const INVOICE_STATUS: Record<string, string> = { no: "لا شيء للفوترة", "to invoice": "جاهز للفوترة", invoiced: "مفوتر", upselling: "فرصة بيع إضافي" };
export const MOVE_STATUS: Record<string, string> = { pending: "لم يُسلَّم", started: "بدأ", partial: "جزئي", full: "مكتمل" };

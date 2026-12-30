import type { AdvanceKind, AdvanceState } from "@/lib/types";

export const ADVANCE = {
  delivery: {
    title: "التسليم المسبق", one: "تسليم مسبق", newTitle: "تسليم مسبق جديد", partner: "العميل", partnerPh: "ابحث عن عميل…", base: "/pre-deliveries",
    perm: "predelivery", trade: "sale", priceKey: "sale_price", role: "customer", orderBase: "/sales", orderPerm: "sales.view", order: "أمر البيع",
    subtitle: "الاعتماد ينشئ أمر البيع وإذن التسليم وفاتورة العميل (والدفعة إن اخترت) في أودو دفعة واحدة.",
    confirmDraft: "ستخرج البضاعة من المخزن الآن، ويبقى أمر البيع وفاتورة العميل مسودة في أودو حتى يعتمدها المسؤول. متابعة؟",
    confirm: "سيُنشأ في أودو أمر بيع مؤكد وإذن تسليم وفاتورة عميل، وتُسجَّل الدفعة إن كان الدفع فورياً. متابعة؟",
  },
  receipt: {
    title: "الاستلام المسبق", one: "استلام مسبق", newTitle: "استلام مسبق جديد", partner: "المورد", partnerPh: "ابحث عن مورد…", base: "/pre-receipts",
    perm: "prereceipt", trade: "purchase", priceKey: "cost", role: "vendor", orderBase: "/purchases", orderPerm: "purchases.view", order: "أمر الشراء",
    subtitle: "الاعتماد ينشئ أمر الشراء وإذن الاستلام وفاتورة المورد (والدفعة إن اخترت) في أودو دفعة واحدة.",
    confirmDraft: "ستدخل البضاعة المخزن الآن، ويبقى أمر الشراء وفاتورة المورد مسودة في أودو حتى يعتمدها المسؤول. متابعة؟",
    confirm: "سيُنشأ في أودو أمر شراء مؤكد وإذن استلام وفاتورة مورد، وتُسجَّل الدفعة إن كان الدفع فورياً. متابعة؟",
  },
} as const satisfies Record<AdvanceKind, unknown>;

export const ADVANCE_STATE: Record<AdvanceState, { label: string; tone: "slate" | "green" | "red" }> = {
  draft: { label: "مسودة", tone: "slate" }, validated: { label: "معتمد", tone: "green" }, cancelled: { label: "ملغي", tone: "red" },
};
export const PAYMENT_STATE: Record<string, { label: string; tone: "slate" | "amber" | "green" }> = {
  not_paid: { label: "غير مدفوع", tone: "slate" }, partial: { label: "مدفوع جزئياً", tone: "amber" }, paid: { label: "مدفوع", tone: "green" },
};
export const DOC_STATE: Record<string, string> = {
  draft: "مسودة", waiting: "في الانتظار", confirmed: "في الانتظار", assigned: "جاهز", done: "منفّذ", cancel: "ملغي", canceled: "ملغي",
  posted: "مُرحّلة", sale: "مؤكد", purchase: "مؤكد", in_process: "قيد التنفيذ", paid: "مدفوع", rejected: "مرفوض",
};

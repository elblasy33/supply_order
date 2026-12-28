import type { ReturnKind, ReturnState } from "@/lib/types";

export const RETURN = {
  sale: {
    title: "مرتجع المبيعات", one: "مرتجع مبيعات", newTitle: "مرتجع مبيعات جديد", partner: "العميل", partnerPh: "ابحث عن عميل…", base: "/sales-returns",
    perm: "salesreturn", priceKey: "sale_price", role: "customer",
    subtitle: "بضاعة رجعت من عميل: الاعتماد يدخلها المخزن ويُنقص حساب العميل.",
    confirm: "ستدخل البضاعة المخزن ويُسجَّل إشعار خصم يُنقص حساب العميل. رد النقدية، إن وُجد، يُسجَّل من «الخزائن والنقدية».",
    cancel: "ستخرج البضاعة من المخزن مرة أخرى ويعود المبلغ على حساب العميل. متابعة؟",
  },
  purchase: {
    title: "مردود المشتريات", one: "مردود مشتريات", newTitle: "مردود مشتريات جديد", partner: "المورد", partnerPh: "ابحث عن مورد…", base: "/purchase-returns",
    perm: "purchasereturn", priceKey: "cost", role: "vendor",
    subtitle: "بضاعة ترجع لمورد: الاعتماد يُخرجها من المخزن ويُنقص حساب المورد.",
    confirm: "ستخرج البضاعة من المخزن ويُسجَّل إشعار خصم يُنقص حساب المورد. استرداد النقدية، إن وُجد، يُسجَّل من «الخزائن والنقدية».",
    cancel: "ستعود البضاعة إلى المخزن ويعود المبلغ لحساب المورد. متابعة؟",
  },
} as const satisfies Record<ReturnKind, unknown>;

export const RETURN_STATE: Record<ReturnState, { label: string; tone: "slate" | "green" | "red" }> = {
  draft: { label: "مسودة", tone: "slate" }, validated: { label: "معتمد", tone: "green" }, cancelled: { label: "ملغي", tone: "red" },
};
export const REASONS: Record<ReturnKind, string[]> = {
  sale: ["بضاعة تالفة", "منتهية الصلاحية", "صنف غير مطلوب", "كمية زائدة", "لم تُبع"],
  purchase: ["بضاعة تالفة", "منتهية الصلاحية", "صنف غير مطابق", "كمية زائدة", "لم تُبع"],
};

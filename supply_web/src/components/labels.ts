import type { CashMove, PickingKind, PickingState } from "@/lib/types";

/** Source (Arabic) labels; screens translate them with t() where they show them. */
export const KIND: Record<PickingKind, string> = { delivery: "تسليم", receipt: "استلام", internal: "تحويل بين المخازن" };
export const PICKING_STATE: Record<PickingState, [string, "slate" | "amber" | "brand" | "green" | "red"]> = {
  draft: ["مسودة", "slate"], waiting: ["بانتظار", "amber"], confirmed: ["بانتظار التوفر", "amber"],
  assigned: ["جاهز", "brand"], done: ["منفّذ", "green"], cancel: ["ملغي", "red"],
};
export const CASH_KIND: Record<CashMove["kind"], string> = { receipt: "قبض", payment: "صرف", transfer: "تحويل", owner: "جاري شريك", expense: "مصروف" };
export const EXPENSE_STATE: Record<string, string> = { draft: "مسودة", submitted: "مقدَّم", approved: "معتمد", posted: "مرحَّل", in_payment: "قيد الدفع", paid: "مدفوع", refused: "مرفوض" };
export const EXPENSE_SOURCE = { app: "البورتال", odoo: "أودو" } as const;

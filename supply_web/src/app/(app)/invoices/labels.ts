export const INVOICE_KIND = { invoice: "فاتورة عميل", credit_note: "إشعار دائن لعميل", vendor_bill: "فاتورة مورد", vendor_credit_note: "إشعار دائن من مورد" } as const;
export const INVOICE_STATE = { draft: "مسودة", posted: "مرحّلة", cancel: "ملغاة" } as const;
export const PAYMENT_STATE: Record<string, string> = {
  not_paid: "غير مدفوعة", in_payment: "قيد الدفع", paid: "مدفوعة", partial: "مدفوعة جزئياً", reversed: "معكوسة",
  invoicing_legacy: "قديمة", blocked: "موقوفة",
};

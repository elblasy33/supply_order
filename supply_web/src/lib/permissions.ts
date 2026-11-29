/** What a user may do. Authoritative here: Odoo only knows the integration account. */
export const PERMISSIONS = {
  "orders.view": "عرض أوامر التوريد",
  "orders.create": "إنشاء أمر توريد",
  "orders.from_document": "إنشاء أمر توريد من أمر بيع/شراء قائم",
  "orders.edit_draft": "تعديل أصناف الأمر وهو مسودة",
  "orders.edit_confirmed": "تعديل أصناف أمر مؤكد (إضافة، كمية، سعر، حذف)",
  "orders.substitute": "استبدال صنف",
  "orders.confirm": "تأكيد الأمر",
  "orders.cancel": "إلغاء الأمر وإعادته لمسودة",
  "orders.close": "إغلاق الأمر",
  "orders.scan": "مسح الباركود",
  "orders.prepare_transfer": "تجهيز التسليم / الاستلام",
  "orders.create_sale": "إنشاء أمر بيع من الأمر",
  "orders.create_purchase": "إنشاء أمر شراء من الأمر",
  "orders.invoice": "إنشاء فاتورة من الكميات الفعلية",
  "orders.print": "طباعة وتنزيل المستندات",
  "orders.taxes": "جعل الأمر بضرائب أو بدون ضرائب",
  "orders.return": "مرتجع من الأمر (إرجاع ما تم تسليمه/استلامه)",
  "sales.view": "عرض أوامر البيع",
  "sales.edit": "إنشاء وتعديل أوامر البيع",
  "sales.confirm": "تأكيد أمر البيع",
  "sales.cancel": "إلغاء أمر البيع",
  "sales.invoice": "فوترة أمر البيع",
  "sales.return": "مرتجع من أمر البيع",
  "purchases.view": "عرض أوامر الشراء",
  "purchases.edit": "إنشاء وتعديل أوامر الشراء",
  "purchases.confirm": "تأكيد أمر الشراء",
  "purchases.cancel": "إلغاء أمر الشراء",
  "purchases.invoice": "فوترة أمر الشراء",
  "purchases.return": "مرتجع من أمر الشراء",
  "prices.sale": "رؤية أسعار البيع",
  "prices.cost": "رؤية سعر التكلفة وأسعار الشراء السابقة (مزيد من المعلومات)",
  "warehouse.view": "عرض أذونات المخزن (التسليم والاستلام)",
  "warehouse.process": "تحديد الكميات والتشغيلات ومسح الباركود في الأذونات",
  "warehouse.validate": "تأكيد التسليم / الاستلام",
  "warehouse.return": "إنشاء مرتجع من إذن منفّذ",
  "warehouse.cancel": "إلغاء إذن",
  "warehouse.transfer": "تحويل بين المخازن",
  "alerts.view": "عرض التنبيهات (الصلاحية والمشتريات التلقائية)",
  "accounting.reconcile": "التسوية الجماعية للفواتير",
  "accounting.ledger": "أرصدة العملاء والموردين وكشوف الحساب",
  "invoices.view": "عرض الفواتير (عرض فقط)",
  "rebates.view": "عرض الخصومات المؤجلة",
  "rebates.manage": "تكوين وتسوية الخصومات المؤجلة",
  "cash.view": "عرض الخزائن وحركتها",
  "cash.receive": "قبض نقدية (من عميل أو مورد)",
  "cash.pay": "صرف نقدية (لعميل أو مورد)",
  "cash.transfer": "تحويل أموال بين الخزائن",
  "expenses.create": "تسجيل مصروف على الشركة",
  "settings.users": "إدارة المستخدمين",
  "settings.roles": "إدارة الأدوار والصلاحيات",
  "settings.odoo": "إعدادات الاتصال بأودو",
  "settings.workflow": "إعدادات سير العمل (التسليم والفاتورة التلقائية)",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const PERMISSION_GROUPS: { title: string; keys: Permission[] }[] = [
  {
    title: "أوامر التوريد",
    keys: [
      "orders.view", "orders.create", "orders.from_document", "orders.edit_draft", "orders.edit_confirmed",
      "orders.substitute", "orders.confirm", "orders.cancel", "orders.close", "orders.scan",
      "orders.prepare_transfer", "orders.create_sale", "orders.create_purchase", "orders.invoice", "orders.print",
      "orders.taxes", "orders.return",
    ],
  },
  { title: "أوامر البيع", keys: ["sales.view", "sales.edit", "sales.confirm", "sales.cancel", "sales.invoice", "sales.return"] },
  { title: "أوامر الشراء", keys: ["purchases.view", "purchases.edit", "purchases.confirm", "purchases.cancel", "purchases.invoice", "purchases.return"] },
  { title: "الأسعار", keys: ["prices.sale", "prices.cost"] },
  { title: "المخزن (التسليم والاستلام)", keys: ["warehouse.view", "warehouse.process", "warehouse.validate", "warehouse.return", "warehouse.cancel", "warehouse.transfer"] },
  { title: "التنبيهات", keys: ["alerts.view"] },
  { title: "المحاسبة", keys: ["invoices.view", "accounting.reconcile", "accounting.ledger", "rebates.view", "rebates.manage"] },
  { title: "الخزينة والمصروفات", keys: ["cash.view", "cash.receive", "cash.pay", "cash.transfer", "expenses.create"] },
  { title: "الإعدادات", keys: ["settings.users", "settings.roles", "settings.odoo", "settings.workflow"] },
];

/** Roles created on first run; all of them can be edited in the app. */
export const DEFAULT_ROLES: { name: string; permissions: Permission[] }[] = [
  { name: "مدير النظام", permissions: ALL_PERMISSIONS },
  {
    name: "مدير توريد",
    permissions: ALL_PERMISSIONS.filter((p) => !p.startsWith("settings.")),
  },
  {
    name: "مندوب مبيعات",
    permissions: [
      "orders.view", "orders.create", "orders.from_document", "orders.edit_draft", "orders.confirm",
      "orders.cancel", "orders.scan", "orders.create_sale", "orders.create_purchase", "orders.print", "warehouse.view",
      "orders.taxes", "prices.sale",
      "sales.view", "sales.edit", "sales.confirm", "sales.cancel", "purchases.view", "purchases.edit", "purchases.confirm",
    ],
  },
  {
    name: "أمين مخزن",
    permissions: [
      "orders.view", "orders.edit_draft", "orders.edit_confirmed", "orders.substitute", "orders.scan",
      "orders.prepare_transfer", "orders.print", "alerts.view",
      "warehouse.view", "warehouse.process", "warehouse.validate", "warehouse.return", "warehouse.cancel",
      "warehouse.transfer", "orders.return", "sales.view", "purchases.view", "sales.return", "purchases.return",
    ],
  },
  {
    name: "محاسب",
    permissions: [
      "orders.view", "orders.invoice", "orders.print", "accounting.reconcile", "rebates.view", "rebates.manage", "warehouse.view",
      "cash.view", "cash.receive", "cash.pay", "cash.transfer", "expenses.create", "accounting.ledger",
      "invoices.view", "prices.sale", "prices.cost", "sales.view", "purchases.view", "sales.invoice", "purchases.invoice",
    ],
  },
];

/** The order action (as named by supply.api `allowed_actions`) each permission opens. */
export const ACTION_PERMISSION: Record<string, Permission> = {
  edit: "orders.edit_draft",
  add_line: "orders.edit_draft",
  substitute: "orders.substitute",
  confirm: "orders.confirm",
  cancel: "orders.cancel",
  reset_draft: "orders.cancel",
  close: "orders.close",
  prepare_transfer: "orders.prepare_transfer",
  create_sale_order: "orders.create_sale",
  create_purchase_order: "orders.create_purchase",
  create_invoice: "orders.invoice",
  print: "orders.print",
};

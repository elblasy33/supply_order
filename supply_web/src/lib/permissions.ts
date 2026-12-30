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
  "orders.close": "إغلاق الأمر وإعادة فتحه",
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
  "predelivery.view": "عرض التسليمات المسبقة",
  "predelivery.prices": "رؤية الأسعار والمبالغ في التسليم المسبق (مع «رؤية أسعار البيع»)",
  "predelivery.edit": "إنشاء وتعديل تسليم مسبق (مسودة)",
  "predelivery.validate": "اعتماد التسليم المسبق (ينشئ أمر البيع والتسليم والفاتورة والدفعة)",
  "predelivery.cancel": "إلغاء التسليم المسبق وعكس مستنداته",
  "prereceipt.view": "عرض الاستلامات المسبقة",
  "prereceipt.prices": "رؤية الأسعار والمبالغ في الاستلام المسبق (مع «رؤية سعر التكلفة»)",
  "prereceipt.edit": "إنشاء وتعديل استلام مسبق (مسودة)",
  "prereceipt.validate": "اعتماد الاستلام المسبق (ينشئ أمر الشراء والاستلام والفاتورة والدفعة)",
  "prereceipt.cancel": "إلغاء الاستلام المسبق وعكس مستنداته",
  "salesreturn.view": "عرض مرتجعات المبيعات",
  "salesreturn.edit": "تسجيل مرتجع مبيعات (مسودة)",
  "salesreturn.validate": "اعتماد مرتجع المبيعات (يدخل البضاعة المخزن ويُنقص حساب العميل)",
  "salesreturn.cancel": "إلغاء مرتجع مبيعات معتمد وعكس أثره",
  "purchasereturn.view": "عرض مردودات المشتريات",
  "purchasereturn.edit": "تسجيل مردود مشتريات (مسودة)",
  "purchasereturn.validate": "اعتماد مردود المشتريات (يُخرج البضاعة من المخزن ويُنقص حساب المورد)",
  "purchasereturn.cancel": "إلغاء مردود مشتريات معتمد وعكس أثره",
  "documents.approve": "اعتماد الأوامر والفواتير (بدونها: تتحرك البضاعة في المخزن ويبقى الأمر والفاتورة والإشعار مسودة)",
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
  "partners.view": "عرض العملاء والموردين وملفاتهم",
  "partners.edit": "تعديل هاتف العميل وحد الائتمان",
  "invoices.view": "عرض الفواتير (عرض فقط)",
  "rebates.view": "عرض الخصومات المؤجلة",
  "rebates.manage": "تكوين وتسوية الخصومات المؤجلة",
  "van.use": "وضع المندوب: البيع من السيارة والتحصيل والزيارات (يشمل أسعار البيع وأرصدة العملاء)",
  "van.price": "تغيير السعر والخصم عند البيع من السيارة",
  "van.manage": "إدارة سيارات المندوبين وخطوط السير واستلام العهدة",
  "cash.view": "عرض الخزائن وحركتها",
  "cash.receive": "قبض نقدية (من عميل أو مورد)",
  "cash.pay": "صرف نقدية (لعميل أو مورد)",
  "cash.transfer": "تحويل أموال بين الخزائن",
  "owners.view": "عرض حسابات الشركاء الجارية وكشوفها",
  "owners.transfer": "تحويل أموال بين الخزائن وحسابات الشركاء الجارية",
  "expenses.create": "تسجيل مصروف على الشركة وعرض كل المصروفات",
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
  { title: "التسليم المسبق", keys: ["predelivery.view", "predelivery.prices", "predelivery.edit", "predelivery.validate", "predelivery.cancel"] },
  { title: "الاستلام المسبق", keys: ["prereceipt.view", "prereceipt.prices", "prereceipt.edit", "prereceipt.validate", "prereceipt.cancel"] },
  { title: "مرتجع المبيعات", keys: ["salesreturn.view", "salesreturn.edit", "salesreturn.validate", "salesreturn.cancel"] },
  { title: "مردود المشتريات", keys: ["purchasereturn.view", "purchasereturn.edit", "purchasereturn.validate", "purchasereturn.cancel"] },
  { title: "اعتماد المستندات", keys: ["documents.approve"] },
  { title: "العملاء والموردون", keys: ["partners.view", "partners.edit"] },
  { title: "المندوبون والسيارات", keys: ["van.use", "van.price", "van.manage"] },
  { title: "الأسعار", keys: ["prices.sale", "prices.cost"] },
  { title: "المخزن (التسليم والاستلام)", keys: ["warehouse.view", "warehouse.process", "warehouse.validate", "warehouse.return", "warehouse.cancel", "warehouse.transfer"] },
  { title: "التنبيهات", keys: ["alerts.view"] },
  { title: "المحاسبة", keys: ["invoices.view", "accounting.reconcile", "accounting.ledger", "rebates.view", "rebates.manage"] },
  { title: "الخزينة والمصروفات", keys: ["cash.view", "cash.receive", "cash.pay", "cash.transfer", "owners.view", "owners.transfer", "expenses.create"] },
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
      "sales.view", "sales.edit", "sales.confirm", "sales.cancel", "purchases.view", "purchases.edit", "purchases.confirm", "partners.view", "van.use",
      "documents.approve",
    ],
  },
  {
    name: "أمين مخزن",
    permissions: [
      "orders.view", "orders.edit_draft", "orders.edit_confirmed", "orders.substitute", "orders.scan",
      "orders.prepare_transfer", "orders.print", "alerts.view",
      "warehouse.view", "warehouse.process", "warehouse.validate", "warehouse.return", "warehouse.cancel",
      "warehouse.transfer", "orders.return", "sales.view", "purchases.view", "sales.return", "purchases.return",
      "salesreturn.view", "salesreturn.edit", "purchasereturn.view", "purchasereturn.edit",
    ],
  },
  {
    name: "محاسب",
    permissions: [
      "orders.view", "orders.invoice", "orders.print", "accounting.reconcile", "rebates.view", "rebates.manage", "warehouse.view",
      "cash.view", "cash.receive", "cash.pay", "cash.transfer", "owners.view", "owners.transfer", "expenses.create", "accounting.ledger",
      "invoices.view", "prices.sale", "prices.cost", "sales.view", "purchases.view", "sales.invoice", "purchases.invoice", "partners.view", "partners.edit",
      "salesreturn.view", "salesreturn.edit", "salesreturn.validate", "purchasereturn.view", "purchasereturn.edit", "purchasereturn.validate",
      "documents.approve",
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
  reopen: "orders.close",
  prepare_transfer: "orders.prepare_transfer",
  create_sale_order: "orders.create_sale",
  create_purchase_order: "orders.create_purchase",
  create_invoice: "orders.invoice",
  print: "orders.print",
};

/**
 * Prices on a pre-delivery / pre-receipt: a level of its own, so whoever hands the goods over can work without them.
 * It narrows the general price permission and never widens it (the item prices in the form come through that one).
 */
export function seesAdvancePrices(perms: { has: (p: Permission) => boolean }, kind: "delivery" | "receipt") {
  return kind === "delivery" ? perms.has("prices.sale") && perms.has("predelivery.prices") : perms.has("prices.cost") && perms.has("prereceipt.prices");
}

/** Validating by someone who may not approve documents: the goods move, and what comes with them stays a draft in Odoo. */
export const draftsOnly = (action: string, perms: { has: (p: Permission) => boolean }) =>
  action === "validate" && !perms.has("documents.approve") ? { approve: false } : {};

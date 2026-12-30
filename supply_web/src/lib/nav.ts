import type { Permission } from "./permissions";

export type NavItem = { href: string; label: string; perm?: Permission; section?: string };

/** Every screen of the menu, in its order. The first one a user may open is where signing in takes them. */
export const NAV: NavItem[] = [
  { href: "/", label: "لوحة التحكم" },
  { href: "/orders", label: "أوامر التوريد", perm: "orders.view", section: "العمليات" },
  { href: "/sales", label: "أوامر البيع", perm: "sales.view", section: "العمليات" },
  { href: "/purchases", label: "أوامر الشراء", perm: "purchases.view", section: "العمليات" },
  { href: "/pre-deliveries", label: "التسليم المسبق", perm: "predelivery.view", section: "العمليات" },
  { href: "/pre-receipts", label: "الاستلام المسبق", perm: "prereceipt.view", section: "العمليات" },
  { href: "/sales-returns", label: "مرتجع المبيعات", perm: "salesreturn.view", section: "العمليات" },
  { href: "/purchase-returns", label: "مردود المشتريات", perm: "purchasereturn.view", section: "العمليات" },
  { href: "/van", label: "وضع المندوب", perm: "van.use", section: "العمليات" },
  { href: "/vans", label: "السيارات والعهدة", perm: "van.manage", section: "العمليات" },
  { href: "/partners", label: "العملاء والموردون", perm: "partners.view", section: "العمليات" },
  { href: "/warehouse", label: "المخزن (تسليم/استلام)", perm: "warehouse.view", section: "المخزن" },
  { href: "/stock", label: "أرصدة المخزون", perm: "warehouse.view", section: "المخزن" },
  { href: "/alerts", label: "التنبيهات", perm: "alerts.view", section: "المخزن" },
  { href: "/pending", label: "بانتظار الاعتماد", perm: "documents.approve", section: "المحاسبة" },
  { href: "/invoices", label: "الفواتير", perm: "invoices.view", section: "المحاسبة" },
  { href: "/accounting/balances", label: "أرصدة العملاء والموردين", perm: "accounting.ledger", section: "المحاسبة" },
  { href: "/accounting/reconcile", label: "التسوية الجماعية", perm: "accounting.reconcile", section: "المحاسبة" },
  { href: "/rebates", label: "الخصومات المؤجلة", perm: "rebates.view", section: "المحاسبة" },
  { href: "/cash", label: "الخزائن والنقدية", perm: "cash.view", section: "الخزينة" },
  { href: "/owners", label: "حسابات الشركاء", perm: "owners.view", section: "الخزينة" },
  { href: "/expenses", label: "المصروفات", perm: "expenses.create", section: "الخزينة" },
  { href: "/settings/users", label: "المستخدمون", perm: "settings.users", section: "الإعدادات" },
  { href: "/settings/roles", label: "الأدوار والصلاحيات", perm: "settings.roles", section: "الإعدادات" },
  { href: "/settings/workflow", label: "سير العمل", perm: "settings.workflow", section: "الإعدادات" },
  { href: "/settings/odoo", label: "الاتصال بأودو", perm: "settings.odoo", section: "الإعدادات" },
];

/** Dashboard sections, each asked for only when the user may see it. */
export const DASHBOARD: Record<string, Permission> = {
  orders: "orders.view", sales: "sales.view", purchases: "purchases.view", predelivery: "predelivery.view", prereceipt: "prereceipt.view",
  salesreturn: "salesreturn.view", purchasereturn: "purchasereturn.view",
  customer_invoices: "invoices.view", vendor_invoices: "invoices.view", warehouse: "warehouse.view", expiry: "alerts.view", rebates: "rebates.view",
};

type Perms = { has: (p: Permission) => boolean };
export const dashboardSections = (perms: Perms) => Object.keys(DASHBOARD).filter((s) => perms.has(DASHBOARD[s]));
export const visibleNav = (perms: Perms) => NAV.filter((i) => (i.perm ? perms.has(i.perm) : dashboardSections(perms).length > 0));
/** Where this user starts: the dashboard when it has something for them, else their first screen (null: no permission at all). */
export const homeOf = (perms: Perms): string | null => visibleNav(perms)[0]?.href ?? null;

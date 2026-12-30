"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import clsx from "clsx";
import {
  Bell, BookUser, Boxes, Contact, ChevronDown, ShoppingBag, ShoppingCart, FileText, Workflow, ChevronsLeft, ChevronsRight, ClipboardList, Gift, LayoutDashboard, LogOut, Menu, Plug, Scale,
  ShieldCheck, Users, Warehouse, X, Wallet, Receipt, PackageCheck, PackagePlus, Truck, KeyRound, HandCoins, Hourglass, Undo2, PackageMinus } from "lucide-react";
import { CanProvider } from "@/components/can";
import { LeaveGuard } from "@/components/leave-guard";
import { NewMenu } from "@/components/new-menu";
import { visibleNav, type NavItem } from "@/lib/nav";
import { LocaleToggle } from "@/components/locale-toggle";
import { OdooStatusBanner, OdooStatusPill, OdooStatusProvider } from "@/components/odoo-status";
import { InstallPrompt } from "@/components/pwa";
import { SyncAgent, SyncBanner, SignOutGuard } from "@/components/sync";
import { ThemeToggle } from "@/components/theme-toggle";
import { useLocale, useT } from "@/lib/i18n/client";

const ICON: Record<string, React.ReactNode> = Object.fromEntries(Object.entries({
  "/": LayoutDashboard, "/orders": ClipboardList, "/sales": ShoppingBag, "/purchases": ShoppingCart, "/pre-deliveries": PackageCheck, "/pre-receipts": PackagePlus, "/sales-returns": Undo2, "/purchase-returns": PackageMinus,
  "/van": Truck, "/vans": KeyRound, "/partners": Contact, "/stock": Boxes, "/warehouse": Warehouse, "/alerts": Bell, "/invoices": FileText, "/pending": Hourglass, "/accounting/reconcile": Scale, "/accounting/balances": BookUser, "/rebates": Gift,
  "/cash": Wallet, "/owners": HandCoins, "/expenses": Receipt, "/settings/users": Users, "/settings/roles": ShieldCheck, "/settings/workflow": Workflow, "/settings/odoo": Plug,
}).map(([href, Icon]) => [href, <Icon key={href} className="size-5" />]));

export function Shell({
  user, permissions, logoutAction, defaultCollapsed, children,
}: {
  user: { id: number; name: string; roleName: string };
  permissions: string[];
  logoutAction: () => Promise<void>;
  defaultCollapsed: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  const locale = useLocale();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const visible = visibleNav({ has: (p) => permissions.includes(p) });
  // the settings are rarely needed: folded until opened, so the daily screens fit without scrolling
  const [folds, setFolds] = useState<Record<string, boolean>>({ الإعدادات: true });
  const sections = visible.reduce<Record<string, NavItem[]>>((acc, i) => {
    (acc[i.section ?? ""] ??= []).push(i);
    return acc;
  }, {});
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `sidebar=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }

  // the arrow points where the sidebar will go: towards its own edge to hide, away from it to open
  const hideArrow = (locale === "ar") === collapsed ? <ChevronsLeft className="size-5" /> : <ChevronsRight className="size-5" />;

  const nav = (rail: boolean) => (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label={t("التنقل الرئيسي")}>
      {Object.entries(sections).map(([title, items]) => {
        const folded = !rail && !!folds[title] && !items.some((i) => active(i.href));
        return (
        <div key={title}>
          {title && (rail ? <hr className="mx-2 mb-2 border-line" /> : <button type="button" className="mb-1 flex w-full items-center justify-between rounded-lg px-3 py-1 text-[11px] font-bold tracking-wide text-muted hover:text-ink max-lg:min-h-9"
            aria-expanded={!folded} onClick={() => setFolds((f) => ({ ...f, [title]: !folded }))}>{t(title)} <ChevronDown className={clsx("size-3.5 transition", folded && "rotate-90 ltr:-rotate-90")} /></button>)}
          {!folded && <ul className="space-y-0.5">
            {items.map((i) => (
              <li key={i.href}>
                <Link
                  href={i.href}
                  onClick={() => setOpen(false)}
                  title={rail ? t(i.label) : undefined}
                  aria-label={rail ? t(i.label) : undefined}
                  aria-current={active(i.href) ? "page" : undefined}
                  className={clsx(
                    "flex items-center gap-3 rounded-xl py-2.5 text-sm font-semibold transition",
                    rail ? "justify-center px-0" : "px-3",
                    active(i.href) ? "bg-brand-50 text-brand-700" : "text-ink/80 hover:bg-canvas",
                  )}
                >
                  {ICON[i.href]}
                  {!rail && t(i.label)}
                </Link>
              </li>
            ))}
          </ul>}
        </div>
        );
      })}
    </nav>
  );

  return (
    <CanProvider permissions={permissions}>
    <OdooStatusProvider>
    <LeaveGuard />
    <SyncAgent user={user.id} />
    <div className={clsx("min-h-screen lg:grid lg:transition-[grid-template-columns] lg:duration-200", collapsed ? "lg:grid-cols-[4.5rem_1fr]" : "lg:grid-cols-[17rem_1fr]")}>
      {/* desktop sidebar: full, or a rail of icons to give the work area more room */}
      <aside className="sticky top-0 hidden h-screen flex-col overflow-hidden border-e border-line bg-surface lg:flex" data-collapsed={collapsed}>
        <div className={clsx("flex items-center", collapsed ? "flex-col gap-2 py-3" : "justify-between pe-2")}>
          <Brand rail={collapsed} />
          {collapsed && <OdooStatusPill compact className="size-9" />}
          <button className="btn-ghost px-2" onClick={toggle} aria-expanded={!collapsed} aria-label={collapsed ? t("توسيع الشريط الجانبي") : t("طيّ الشريط الجانبي")}
            title={collapsed ? t("توسيع الشريط الجانبي") : t("طيّ الشريط الجانبي")}>{hideArrow}</button>
        </div>
        <NewMenu className={collapsed ? "mx-3 mb-1 px-0" : "mx-3 mb-1"} compact={collapsed} />
        {nav(collapsed)}
        <UserBox user={user} logoutAction={logoutAction} rail={collapsed} />
      </aside>

      {/* mobile bar + drawer */}
      <header className="safe-top sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface px-4 py-3 lg:hidden">
        <button className="btn-ghost -ms-2 px-2" aria-label={t("القائمة")} onClick={() => setOpen(true)}><Menu className="size-6" /></button>
        <span className="truncate font-extrabold">{t(visible.findLast((i) => active(i.href))?.label ?? "أوامر التوريد")}</span>
        <OdooStatusPill className="ms-auto min-h-10 rounded-full border border-line px-3" />
        <NewMenu compact />
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button aria-label={t("إغلاق")} className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="safe-top safe-bottom absolute inset-y-0 start-0 flex w-72 flex-col bg-surface shadow-xl">
            <div className="flex items-center justify-between pe-3">
              <Brand />
              <button className="btn-ghost px-2" aria-label={t("إغلاق")} onClick={() => setOpen(false)}><X className="size-5" /></button>
            </div>
            {nav(false)}
            <UserBox user={user} logoutAction={logoutAction} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <main className="safe-bottom min-w-0 p-4 sm:p-6 lg:p-8">
        <div className="mx-auto w-full max-w-[1800px]">
          {/* the salesman's screen works without a network and says so itself */}
          {path !== "/van" && <OdooStatusBanner canSettings={permissions.includes("settings.odoo")} />}
          <SyncBanner />
          <InstallPrompt />
          {children}
        </div>
      </main>
    </div>
    </OdooStatusProvider>
    </CanProvider>
  );
}

function Brand({ rail = false }: { rail?: boolean }) {
  const t = useT();
  return (
    <div className={clsx("flex items-center gap-3", rail ? "justify-center" : "px-5 py-5")}>
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-fill text-lg font-black text-white">{t("ت")}</div>
      {!rail && (
        <div className="min-w-0 leading-tight">
          <p className="font-extrabold">{t("أوامر التوريد")}</p>
          <OdooStatusPill className="-ms-0.5 mt-0.5" />
        </div>
      )}
    </div>
  );
}

function UserBox({ user, logoutAction, rail = false, onNavigate }: { user: { name: string; roleName: string }; logoutAction: () => Promise<void>; rail?: boolean; onNavigate?: () => void }) {
  const t = useT();
  return (
    <div className="border-t border-line p-3">
      <div className={clsx("mb-2 flex gap-1", rail ? "flex-col items-center" : "items-center")}>
        <ThemeToggle compact={rail} />
        <LocaleToggle compact={rail} />
      </div>
      <div className={clsx("flex items-center gap-3 rounded-xl px-2 py-2", rail && "flex-col px-0")}>
        <Link href="/account" onClick={onNavigate} title={t("حسابي وكلمة المرور")} aria-label={t("حسابي وكلمة المرور")} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl hover:bg-canvas">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-100 font-bold text-brand-700">{user.name.slice(0, 1)}</span>
          {!rail && (
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-sm font-bold">{user.name}</span>
              <span className="block truncate text-xs text-muted">{t(user.roleName)}</span>
            </span>
          )}
        </Link>
        <SignOutGuard action={logoutAction}><LogOut className="size-5" /></SignOutGuard>
      </div>
    </div>
  );
}

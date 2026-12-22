"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Landmark,
  Layers,
  IndianRupee,
  CalendarDays,
  FileText,
  History,
  BookOpen,
  LogOut,
  Search,
  Lock,
  Upload,
  FileCheck2,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { cn } from "@/lib/utils";
import { getTodayIST, formatDateDDMMYYYY } from "@/lib/calculations/date";
import { Input } from "@/components/ui/input";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  const { profile, setProfile } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [globalSearch, setGlobalSearch] = useState("");

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setProfile(null);
    router.push("/login");
    router.refresh();
  };

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    if (!q) return;
    router.push(`/loans?q=${encodeURIComponent(q)}`);
  };

  const isAdmin = profile?.role === "ADMIN";

  const navItems = [
    { href: "/dashboard", label: t.nav.dashboard, icon: LayoutDashboard },
    { href: "/collections", label: t.nav.collections, icon: IndianRupee },
    { href: "/customers", label: t.nav.customers, icon: Users },
    { href: "/loans", label: t.nav.loans, icon: Landmark },
    { href: "/loans/plans", label: t.nav.plans, icon: Layers },
    { href: "/calendar", label: t.nav.calendar, icon: CalendarDays },
    { href: "/reports", label: t.nav.reports, icon: FileText },
    { href: "/bulk-process", label: t.nav.bulkProcess, icon: Upload, adminOnly: true },
    { href: "/reconciliation", label: "PDF Sync", icon: FileCheck2, adminOnly: true },
    { href: "/audit-logs", label: t.nav.auditLogs, icon: History, adminOnly: true },
    { href: "/guide", label: t.nav.guide, icon: BookOpen, adminOnly: true },
  ].filter((item) => {
    if (item.adminOnly && !isAdmin) return false;
    return true;
  });

  // Split all sidebar menus evenly: half on top of page, half on bottom of page for mobile & tablet
  const splitIdx = Math.ceil(navItems.length / 2);
  const topNavItems = navItems.slice(0, splitIdx);
  const bottomNavItems = navItems.slice(splitIdx);

  const isRouteActive = (href: string) =>
    pathname === href ||
    (href !== "/loans" && pathname.startsWith(`${href}/`)) ||
    (href === "/loans" && pathname.startsWith("/loans/") && !pathname.startsWith("/loans/plans"));

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="border-b border-slate-800 px-4 py-4">
        <Link href="/dashboard" className="block">
          <p className="text-sm font-bold tracking-wide text-white">{t.appName}</p>
          <p className="mt-0.5 text-[11px] text-slate-400">{t.appTagline}</p>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = isRouteActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "bg-primary text-white shadow-sm"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-3 text-xs">
        {profile && (
          <div className="mb-2.5 rounded-md bg-slate-800/80 px-3 py-2">
            <p className="truncate font-semibold text-white">
              {profile.username || profile.full_name}
            </p>
            <p className="mt-1 inline-block rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
              {t.roles[profile.role] ?? profile.role}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-slate-800 px-3 py-2.5 text-xs font-medium text-slate-200 hover:bg-rose-700 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          {t.nav.logout}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 pb-24 xl:pb-0">
      {/* Desktop Sidebar (xl+) */}
      <aside className="no-print hidden w-60 shrink-0 xl:block">{sidebarContent}</aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky/Fixed Top Header + Top-Half Menu Bar (Mobile & Tablet) */}
        <header className="no-print fixed top-0 left-0 right-0 z-40 border-b bg-white shadow-sm xl:sticky xl:top-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <Link href="/dashboard" className="xl:hidden shrink-0 font-bold text-xs sm:text-sm text-slate-900">
                {t.appName}
              </Link>
              <form onSubmit={handleGlobalSearch} className="relative flex-1 max-w-xs sm:max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder={`${t.common.search}: ${t.customers.fullName} / ID`}
                  className="h-9 pl-8 text-xs sm:text-sm"
                />
              </form>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {profile && !isAdmin && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] sm:text-[11px] font-semibold text-amber-800">
                  <Lock className="h-3 w-3" />
                  {t.common.readOnlyBadge}
                </span>
              )}
              <span className="hidden rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 md:inline-block">
                {formatDateDDMMYYYY(getTodayIST())}
              </span>
              <LanguageSwitcher />
              <button
                type="button"
                onClick={handleLogout}
                title={t.nav.logout}
                className="xl:hidden inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.nav.logout}</span>
              </button>
            </div>
          </div>

          {/* Top Half of All Menus (Mobile & Tablet: < xl) */}
          <nav
            aria-label="Top navigation"
            className="grid border-t border-slate-200 bg-slate-900 px-1 py-1.5 xl:hidden"
            style={{ gridTemplateColumns: `repeat(${topNavItems.length}, minmax(0, 1fr))` }}
          >
            {topNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = isRouteActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] sm:text-xs font-medium transition-colors",
                    isActive
                      ? "bg-primary text-white shadow-sm"
                      : "text-slate-200 hover:bg-slate-800 hover:text-white"
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="w-full truncate text-center leading-tight">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </header>

        <main className="flex-1 px-3 pb-4 pt-[130px] sm:px-4 sm:pb-4 sm:pt-[126px] md:px-6 md:pb-6 xl:pt-6">{children}</main>
      </div>

      {/* Bottom Half of All Menus (Mobile & Tablet: < xl) — Sticky/Fixed while page scrolls */}
      <nav
        aria-label="Bottom navigation"
        className="no-print fixed bottom-0 left-0 right-0 z-40 grid border-t border-slate-700 bg-slate-900 px-1 py-1.5 shadow-2xl xl:hidden"
        style={{ gridTemplateColumns: `repeat(${bottomNavItems.length}, minmax(0, 1fr))` }}
      >
        {bottomNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = isRouteActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] sm:text-xs font-medium transition-colors",
                isActive
                  ? "bg-primary text-white shadow-sm"
                  : "text-slate-200 hover:bg-slate-800 hover:text-white"
              )}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span className="w-full truncate text-center leading-tight">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

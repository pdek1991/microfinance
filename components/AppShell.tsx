"use client";

import React, { useEffect, useState } from "react";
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
  Menu,
  X,
  Search,
  Lock,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import type { Profile } from "@/types/database";
import { cn } from "@/lib/utils";
import { getTodayIST, formatDateDDMMYYYY } from "@/lib/calculations/date";
import { Input } from "@/components/ui/input";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [globalSearch, setGlobalSearch] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.profile) {
          setProfile(data.profile);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    router.push("/login");
    router.refresh();
  };

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    if (!q) return;
    router.push(`/loans?q=${encodeURIComponent(q)}`);
    setMobileOpen(false);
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
    { href: "/audit-logs", label: t.nav.auditLogs, icon: History, adminOnly: true },
    { href: "/guide", label: t.nav.guide, icon: BookOpen, adminOnly: true },
  ].filter((item) => {
    if (item.adminOnly && !isAdmin) return false;
    return true;
  });

  // Primary 5 tabs for mobile bottom navigation bar
  const mobileQuickTabs = [
    { href: "/dashboard", label: t.nav.dashboard, icon: LayoutDashboard },
    { href: "/collections", label: t.nav.collections, icon: IndianRupee },
    { href: "/customers", label: t.nav.customers, icon: Users },
    { href: "/loans", label: t.nav.loans, icon: Landmark },
    { href: "/calendar", label: t.nav.calendar, icon: CalendarDays },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="border-b border-slate-800 px-4 py-4">
        <Link href="/dashboard" className="block" onClick={() => setMobileOpen(false)}>
          <p className="text-sm font-bold tracking-wide text-white">{t.appName}</p>
          <p className="mt-0.5 text-[11px] text-slate-400">{t.appTagline}</p>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            pathname === item.href ||
            (item.href !== "/loans" && pathname.startsWith(`${item.href}/`)) ||
            (item.href === "/loans" && pathname.startsWith("/loans/") && !pathname.startsWith("/loans/plans"));
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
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
    <div className="flex min-h-screen bg-slate-50 pb-16 lg:pb-0">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-60 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-64 max-w-[82vw]">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2 border-b bg-white px-3 py-2.5 shadow-sm sm:px-4">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-md p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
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

          <div className="flex items-center gap-2">
            {profile && !isAdmin && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800">
                <Lock className="h-3 w-3" />
                {t.common.readOnlyBadge}
              </span>
            )}
            <span className="hidden rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 md:inline-block">
              {formatDateDDMMYYYY(getTodayIST())}
            </span>
            <LanguageSwitcher />
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-4 md:p-6">{children}</main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="no-print fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around border-t bg-white py-1.5 shadow-lg lg:hidden">
        {mobileQuickTabs.map((item) => {
          const Icon = item.icon;
          const isActive =
            pathname === item.href ||
            (item.href !== "/loans" && pathname.startsWith(`${item.href}/`)) ||
            (item.href === "/loans" && pathname.startsWith("/loans/") && !pathname.startsWith("/loans/plans"));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[10px] font-medium",
                isActive ? "text-primary font-semibold" : "text-slate-500"
              )}
            >
              <Icon className="h-5 w-5" />
              <span className="max-w-[64px] truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

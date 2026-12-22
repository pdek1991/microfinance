"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatINR } from "@/lib/calculations/money";
import { addDaysISO, formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import type {
  DashboardCompletedLoanItem,
  DashboardKPIs,
  DashboardMismatchItem,
  DashboardNotReceivedItem,
  DashboardUnapprovedDay,
} from "@/types/database";
import {
  Landmark,
  IndianRupee,
  AlertTriangle,
  CheckCircle2,
  UserPlus,
  CalendarCheck,
  X,
  ArrowRight,
  Layers,
  Award,
  FileCheck2,
} from "lucide-react";

interface PendingCustomerHint {
  customer_id: string;
  customer_name: string;
  loan_code: string;
  expected: number;
  actual: number;
  pending: number;
}

interface DailyTrendRow {
  date: string;
  expected: number;
  actual: number;
  pending: number;
  pendingCustomers: PendingCustomerHint[];
}

function MiniPieChart({ expected, actual }: { expected: number; actual: number }) {
  const size = 48;
  const r = 18;
  const circ = 2 * Math.PI * r;
  const ratio = expected > 0 ? Math.min(1, Math.max(0, actual / expected)) : actual > 0 ? 1 : 0;
  const isShort = actual < expected;
  const collectedDash = ratio * circ;
  const pendingDash = Math.max(0, circ - collectedDash);

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className="shrink-0">
      <circle cx="24" cy="24" r={r} fill="none" stroke={isShort ? "#fecaca" : "#e2e8f0"} strokeWidth="9" />
      {pendingDash > 0 && isShort && (
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke="#dc2626"
          strokeWidth="9"
          strokeDasharray={`${pendingDash} ${circ}`}
          strokeDashoffset={-collectedDash}
          transform="rotate(-90 24 24)"
        />
      )}
      {collectedDash > 0 && (
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke="#10b981"
          strokeWidth="9"
          strokeDasharray={`${collectedDash} ${circ}`}
          transform="rotate(-90 24 24)"
        />
      )}
      <text x="24" y="27" textAnchor="middle" className="fill-slate-800 text-[9px] font-bold">
        {Math.round(ratio * 100)}%
      </text>
    </svg>
  );
}

export default function DashboardPage() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const router = useRouter();
  const todayIST = getTodayIST();
  const [fromDate, setFromDate] = useState(addDaysISO(todayIST, -6));
  const [toDate, setToDate] = useState(todayIST);
  const [kpis, setKpis] = useState<DashboardKPIs | null>(null);
  const [notReceivedItems, setNotReceivedItems] = useState<DashboardNotReceivedItem[]>([]);
  const [unapprovedDays, setUnapprovedDays] = useState<DashboardUnapprovedDay[]>([]);
  const [completedLoansList, setCompletedLoansList] = useState<DashboardCompletedLoanItem[]>([]);
  const [mismatchLoans, setMismatchLoans] = useState<DashboardMismatchItem[]>([]);
  const [trends, setTrends] = useState<DailyTrendRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showUnapprovedPopup, setShowUnapprovedPopup] = useState(true);
  const [hoveredTrendDate, setHoveredTrendDate] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const dashRes = await fetch(
        `/api/dashboard?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`
      );
      if (dashRes.ok) {
        const data = await dashRes.json();
        setKpis(data.kpis);
        setNotReceivedItems(data.notReceivedItems ?? []);
        setUnapprovedDays(data.unapprovedDays ?? []);
        setCompletedLoansList(data.completedLoansList ?? []);
        setMismatchLoans(data.mismatchLoans ?? []);
        setTrends(data.dailyTrends ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const isAdmin = profile?.role === "ADMIN";

  const closureBadgeLabel = (type: DashboardCompletedLoanItem["closure_type"]) => {
    if (type === "PRECLOSURE") return lang === "mr" ? "मुदतपूर्व बंद" : "Preclosure";
    if (type === "FULL_RECOVERY") return lang === "mr" ? "पूर्ण वसुली" : "Full Recovery";
    return lang === "mr" ? "कालावधी पूर्ण" : "Tenure Completed";
  };

  return (
    <AppShell>
      <div className="space-y-5">
        {/* Header */}
        <div className="page-sticky-header flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.dashboard.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">{t.dashboard.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 w-[134px] text-xs"
            />
            <span className="text-xs text-slate-500">-</span>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 w-[134px] text-xs"
            />
            <Button size="sm" variant="outline" onClick={loadDashboard} className="h-9">
              {t.common.filter}
            </Button>
          </div>
        </div>

        {/* Unapproved Daily Collection Persistent Banner */}
        {unapprovedDays.length > 0 && (
          <div className="flex flex-col gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <CalendarCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div>
                <p className="text-sm font-bold text-amber-950">
                  {t.dashboard.unapprovedPopupTitle} ({unapprovedDays.length})
                </p>
                <p className="text-xs text-amber-800">{t.dashboard.unapprovedPopupDesc}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="default"
                onClick={() => router.push(`/collections?date=${unapprovedDays[0].date}`)}
                className="gap-1.5"
              >
                {t.dashboard.viewAndApprove} ({formatDateDDMMYYYY(unapprovedDays[0].date)})
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
              <Button size="sm" variant="outline" onClick={() => setShowUnapprovedPopup(true)}>
                {lang === "mr" ? "सर्व पहा" : "View All"}
              </Button>
            </div>
          </div>
        )}

        {/* Quick Actions (Mobile Touch-Friendly) */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Link href="/collections" className="w-full sm:w-auto">
            <Button size="sm" className="h-10 w-full gap-1.5 sm:w-auto">
              <IndianRupee className="h-4 w-4" />
              {t.dashboard.recordCollection}
            </Button>
          </Link>
          {isAdmin && (
            <Link href="/customers?new=1" className="w-full sm:w-auto">
              <Button size="sm" variant="outline" className="h-10 w-full gap-1.5 sm:w-auto">
                <UserPlus className="h-4 w-4" />
                {t.dashboard.newCustomer}
              </Button>
            </Link>
          )}
          <Link href="/loans" className="w-full sm:w-auto">
            <Button size="sm" variant="outline" className="h-10 w-full gap-1.5 sm:w-auto">
              <Landmark className="h-4 w-4" />
              {t.nav.loans}
            </Button>
          </Link>
          <Link href="/loans/plans" className="w-full sm:w-auto">
            <Button size="sm" variant="outline" className="h-10 w-full gap-1.5 sm:w-auto">
              <Layers className="h-4 w-4" />
              {t.nav.plans}
            </Button>
          </Link>
          {isAdmin && (
            <Link href="/reconciliation" className="col-span-2 w-full sm:col-span-1 sm:w-auto">
              <Button size="sm" variant="outline" className="h-10 w-full gap-1.5 sm:w-auto">
                <FileCheck2 className="h-4 w-4" />
                {lang === "mr" ? "PDF तारीख जुळणी" : "PDF Reconciliation"}
              </Button>
            </Link>
          )}
        </div>

        {/* KPI Grid */}
        {loading && !kpis ? (
          <p className="text-sm text-slate-500">{t.common.loading}</p>
        ) : kpis ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <KpiCard
                title={t.dashboard.openLoans}
                value={String(kpis.openLoansCount)}
                sub={`${t.dashboard.totalLoansCount}: ${kpis.totalLoansCount} | ${t.dashboard.completedAndPreclosed}: ${kpis.completedLoans + kpis.preclosedLoans}`}
                tone="success"
                icon={<Landmark className="h-4 w-4 text-emerald-600" />}
              />
              <KpiCard
                title={t.dashboard.principalDisbursed}
                value={formatINR(kpis.principalDisbursed)}
                sub={`${t.dashboard.totalCustomers}: ${kpis.totalCustomers}`}
                icon={<IndianRupee className="h-4 w-4 text-indigo-600" />}
              />
              <KpiCard
                title={t.dashboard.dailyRecoveryTarget}
                value={formatINR(kpis.dailyRecoveryTarget)}
                sub={`${t.dashboard.todayActual}: ${formatINR(kpis.todayActualCollection)}`}
                icon={<CheckCircle2 className="h-4 w-4 text-sky-600" />}
              />
              <KpiCard
                title={t.dashboard.remainingRepayment}
                value={formatINR(kpis.remainingContractualRepayment)}
                sub={`${t.dashboard.contractualRepayment}: ${formatINR(kpis.contractualRepaymentAmount)}`}
                tone="warning"
                icon={<IndianRupee className="h-4 w-4 text-amber-600" />}
              />
              <KpiCard
                title={t.dashboard.actualReceived}
                value={formatINR(kpis.actualCollectionReceived)}
                tone="success"
                icon={<IndianRupee className="h-4 w-4 text-emerald-600" />}
              />
              <KpiCard
                title={t.dashboard.todayExpected}
                value={formatINR(kpis.todayExpectedCollection)}
                sub={`${t.dashboard.todayActual}: ${formatINR(kpis.todayActualCollection)}`}
                icon={<CalendarCheck className="h-4 w-4 text-primary" />}
              />
              <KpiCard
                title={t.dashboard.completedAndPreclosed}
                value={`${kpis.completedLoans + kpis.preclosedLoans}`}
                sub={`${lang === "mr" ? "आज पूर्ण" : "Finished today"}: ${kpis.todayCompletedCount}`}
                tone={kpis.todayCompletedCount > 0 ? "success" : "neutral"}
                icon={<Award className="h-4 w-4 text-sky-600" />}
              />
              <KpiCard
                title={lang === "mr" ? "अप्राप्त / फरक" : "Missed / Mismatches"}
                value={`${kpis.notReceivedTotalCount} / ${kpis.mismatchCount}`}
                sub={`${lang === "mr" ? "आज अप्राप्त" : "Not received today"}: ${kpis.notReceivedTodayCount}`}
                tone={kpis.notReceivedTotalCount > 0 || kpis.mismatchCount > 0 ? "danger" : "neutral"}
                icon={<AlertTriangle className="h-4 w-4 text-rose-600" />}
              />
            </div>

            {/* Completed / Loan Repayment Done Card */}
            {completedLoansList.length > 0 && (
              <Card className="border-2 border-sky-300 bg-sky-50/50">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base text-sky-950">
                    <Award className="h-5 w-5 text-sky-600" />
                    {t.dashboard.completedLoansTitle} ({completedLoansList.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {completedLoansList.map((item) => (
                      <Link
                        key={item.loan_id}
                        href={`/loans?customerId=${item.customer_id}&loanId=${item.loan_id}`}
                        className="flex items-center justify-between rounded-md border border-sky-200 bg-white p-3 transition hover:border-sky-400"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {item.customer_name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {item.loan_code} • {formatDateDDMMYYYY(item.closed_date)}
                          </p>
                        </div>
                        <div className="ml-2 shrink-0 text-right">
                          <span className="inline-block rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                            {closureBadgeLabel(item.closure_type)}
                          </span>
                          <p className="mt-0.5 text-xs font-semibold text-slate-700">
                            {formatINR(item.total_actual_received)}
                          </p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Reconciliation Mismatches Card (Days × Daily != Total Paid) */}
            {mismatchLoans.length > 0 && (
              <Card className="border-2 border-amber-400 bg-amber-50/50">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base text-amber-950">
                    <AlertTriangle className="h-5 w-5 text-amber-700" />
                    {t.dashboard.mismatchTitle} ({mismatchLoans.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {mismatchLoans.map((m) => (
                      <Link
                        key={m.loan_id}
                        href={`/loans?customerId=${m.customer_id}&loanId=${m.loan_id}`}
                        className={`flex items-center justify-between rounded-md border bg-white p-3 transition ${
                          m.severity === "SHORT"
                            ? "border-rose-300 hover:border-rose-500"
                            : "border-amber-300 hover:border-amber-500"
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {m.customer_name}
                          </p>
                          <p className="text-[11px] text-slate-600">
                            {m.loan_code} • {m.days_completed}d × {formatINR(m.daily_installment)} ={" "}
                            {formatINR(m.expected_by_days)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {lang === "mr" ? "एकूण जमा" : "Paid"}: {formatINR(m.total_actual_received)}
                          </p>
                        </div>
                        <div className="ml-2 shrink-0 text-right">
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-xs font-bold ${
                              m.severity === "SHORT"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {m.difference >= 0 ? "+" : ""}
                            {formatINR(m.difference)}
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Highlighted Not Received Collections */}
            {notReceivedItems.length > 0 && (
              <Card className="border-2 border-rose-300 bg-rose-50/60">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base text-rose-900">
                    <AlertTriangle className="h-5 w-5 text-rose-600" />
                    {t.dashboard.notReceivedHighlight} ({notReceivedItems.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {notReceivedItems.map((item) => (
                      <Link
                        key={item.schedule_id}
                        href={`/collections?date=${item.scheduled_date}`}
                        className="flex items-center justify-between rounded-md border border-rose-200 bg-white p-3 transition hover:border-rose-400"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {item.customer_name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {item.loan_code} • {formatDateDDMMYYYY(item.scheduled_date)}
                          </p>
                        </div>
                        <div className="ml-2 shrink-0 text-right">
                          <span className="inline-block rounded bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                            ₹0 / {formatINR(item.expected_amount)}
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Daily Collection Trend — Compact Pie Charts (Latest Date on Top, Hover for Pending Names) */}
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{t.dashboard.dailyTrend}</CardTitle>
                  <span className="text-[11px] text-slate-500">
                    {lang === "mr"
                      ? "लाल भाग = अपेक्षितपेक्षा कमी वसुली (बाकी नावांसाठी माउस न्या / टॅप करा)"
                      : "Red = below expected (hover or tap a day to see pending customer names)"}
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                {trends.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.common.noData}</p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {trends.map((row) => {
                      const pendingVal = Math.max(0, row.expected - row.actual);
                      const isShort = pendingVal > 0;
                      const isOpen = hoveredTrendDate === row.date;
                      return (
                        <div
                          key={row.date}
                          onMouseEnter={() => setHoveredTrendDate(row.date)}
                          onMouseLeave={() => setHoveredTrendDate((cur) => (cur === row.date ? null : cur))}
                          onClick={() => setHoveredTrendDate((cur) => (cur === row.date ? null : row.date))}
                          className={`relative flex items-center gap-3 rounded-lg border p-3 text-xs transition cursor-pointer ${
                            isShort
                              ? "border-rose-300 bg-rose-50/50 hover:border-rose-500"
                              : "border-emerald-200 bg-emerald-50/30 hover:border-emerald-400"
                          }`}
                        >
                          <MiniPieChart expected={row.expected} actual={row.actual} />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="font-bold text-slate-900">{formatDateDDMMYYYY(row.date)}</p>
                            <p className="text-[11px] text-slate-600">
                              {lang === "mr" ? "अपेक्षित" : "Exp"}: <strong>{formatINR(row.expected)}</strong>
                            </p>
                            <p className="text-[11px] text-emerald-700">
                              {lang === "mr" ? "जमा" : "Rec"}: <strong>{formatINR(row.actual)}</strong>
                            </p>
                            <p className={`text-[11px] font-semibold ${isShort ? "text-rose-700" : "text-slate-500"}`}>
                              {lang === "mr" ? "बाकी" : "Pend"}: {formatINR(pendingVal)}
                            </p>
                          </div>

                          {isOpen && isShort && row.pendingCustomers?.length > 0 && (
                            <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-rose-300 bg-white p-2.5 shadow-xl">
                              <p className="mb-1 text-[11px] font-bold text-rose-800">
                                {lang === "mr"
                                  ? `बाकी ग्राहक (${row.pendingCustomers.length})`
                                  : `Pending Customers (${row.pendingCustomers.length})`}
                              </p>
                              <ul className="space-y-1 text-[11px] text-slate-700">
                                {row.pendingCustomers.map((pc) => (
                                  <li key={`${row.date}-${pc.loan_code}`} className="flex justify-between gap-2 border-b border-slate-100 pb-0.5 last:border-0">
                                    <span className="truncate font-medium">{pc.customer_name}</span>
                                    <span className="shrink-0 font-semibold text-rose-700">{formatINR(pc.pending)}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>

      {/* Unapproved Daily Collection Popup Modal */}
      {showUnapprovedPopup && unapprovedDays.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b bg-amber-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <CalendarCheck className="h-5 w-5 text-amber-700" />
                <h2 className="text-sm font-bold text-amber-950">
                  {t.dashboard.unapprovedPopupTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowUnapprovedPopup(false)}
                className="rounded p-1 text-slate-500 hover:bg-amber-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[60vh] space-y-2.5 overflow-y-auto p-4">
              <p className="text-xs text-slate-600">{t.dashboard.unapprovedPopupDesc}</p>
              {unapprovedDays.map((day) => (
                <div
                  key={day.date}
                  className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/40 p-3"
                >
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {formatDateDDMMYYYY(day.date)}
                    </p>
                    <p className="text-xs text-slate-600">
                      {day.activeCount} {lang === "mr" ? "सक्रिय कर्जे" : "active loans"} •{" "}
                      {lang === "mr" ? "अपेक्षित" : "Expected"}: {formatINR(day.expectedTotal)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setShowUnapprovedPopup(false);
                      router.push(`/collections?date=${day.date}`);
                    }}
                    className="gap-1"
                  >
                    {t.dashboard.viewAndApprove}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="border-t bg-slate-50 px-4 py-2.5 text-right">
              <Button size="sm" variant="outline" onClick={() => setShowUnapprovedPopup(false)}>
                {t.common.close}
              </Button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

function KpiCard({
  title,
  value,
  sub,
  icon,
  tone = "neutral",
}: {
  title: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger";
}) {
  const borderClass =
    tone === "success"
      ? "border-l-4 border-l-emerald-500"
      : tone === "warning"
      ? "border-l-4 border-l-amber-500"
      : tone === "danger"
      ? "border-l-4 border-l-rose-500"
      : "";

  return (
    <Card className={borderClass}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 px-3 pt-3 pb-1 sm:px-4">
        <CardTitle className="text-[11px] font-medium text-slate-600 sm:text-xs">{title}</CardTitle>
        {icon}
      </CardHeader>
      <CardContent className="px-3 pb-3 sm:px-4">
        <div className="text-lg font-bold text-slate-900 sm:text-xl">{value}</div>
        {sub && <p className="mt-1 text-[10px] text-slate-500 sm:text-[11px]">{sub}</p>}
      </CardContent>
    </Card>
  );
}

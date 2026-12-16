"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatINR } from "@/lib/calculations/money";
import { addDaysISO, formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import type { DashboardKPIs } from "@/types/database";
import {
  Users,
  Landmark,
  IndianRupee,
  AlertTriangle,
  CheckCircle2,
  Send,
  CalendarPlus,
  UserPlus,
} from "lucide-react";

interface DailyTrendRow {
  date: string;
  expected: number;
  actual: number;
}

export default function DashboardPage() {
  const { lang, t } = useLanguage();
  const todayIST = getTodayIST();
  const [fromDate, setFromDate] = useState(addDaysISO(todayIST, -13));
  const [toDate, setToDate] = useState(todayIST);
  const [kpis, setKpis] = useState<DashboardKPIs | null>(null);
  const [trends, setTrends] = useState<DailyTrendRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/dashboard?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`
      );
      if (res.ok) {
        const data = await res.json();
        setKpis(data.kpis);
        setTrends(data.dailyTrends ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleGenerateSchedules = async () => {
    setStatusMsg(null);
    const res = await fetch("/api/collections", { method: "POST", body: "{}" });
    const data = await res.json();
    if (res.ok) {
      setStatusMsg(
        lang === "mr"
          ? `वेळापत्रक अद्ययावत झाले (${data.generatedRows} नवीन नोंदी तयार).`
          : `Schedules synchronized (${data.generatedRows} new rows generated).`
      );
      loadDashboard();
    } else {
      setStatusMsg(lang === "mr" ? data.message_mr : data.message);
    }
  };

  const maxTrend = Math.max(
    1,
    ...trends.map((d) => Math.max(d.expected, d.actual))
  );

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.dashboard.title}</h1>
            <p className="text-sm text-slate-500">{t.dashboard.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 w-36 text-xs"
            />
            <span className="text-xs text-slate-500">-</span>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 w-36 text-xs"
            />
            <Button size="sm" variant="outline" onClick={loadDashboard}>
              {t.common.filter}
            </Button>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/collections">
            <Button size="sm" className="gap-1.5">
              <IndianRupee className="h-4 w-4" />
              {t.dashboard.recordCollection}
            </Button>
          </Link>
          <Link href="/customers">
            <Button size="sm" variant="outline" className="gap-1.5">
              <UserPlus className="h-4 w-4" />
              {t.dashboard.newCustomer}
            </Button>
          </Link>
          <Button size="sm" variant="secondary" onClick={handleGenerateSchedules} className="gap-1.5">
            <CalendarPlus className="h-4 w-4" />
            {t.dashboard.generateSchedules}
          </Button>
          <Link href="/telegram">
            <Button size="sm" variant="outline" className="gap-1.5">
              <Send className="h-4 w-4" />
              {t.dashboard.viewTelegramBatches}
            </Button>
          </Link>
        </div>

        {statusMsg && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {statusMsg}
          </div>
        )}

        {/* KPI Grid */}
        {loading && !kpis ? (
          <p className="text-sm text-slate-500">{t.common.loading}</p>
        ) : kpis ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard
                title={t.dashboard.totalCustomers}
                value={String(kpis.totalCustomers)}
                icon={<Users className="h-4 w-4 text-primary" />}
              />
              <KpiCard
                title={t.dashboard.activeLoans}
                value={String(kpis.activeLoans)}
                sub={`${t.dashboard.completedAndPreclosed}: ${kpis.completedLoans + kpis.preclosedLoans}`}
                icon={<Landmark className="h-4 w-4 text-emerald-600" />}
              />
              <KpiCard
                title={t.dashboard.principalDisbursed}
                value={formatINR(kpis.principalDisbursed)}
                sub={t.loans.originalPrincipal}
                icon={<IndianRupee className="h-4 w-4 text-indigo-600" />}
              />
              <KpiCard
                title={t.dashboard.contractualRepayment}
                value={formatINR(kpis.contractualRepaymentAmount)}
                icon={<CheckCircle2 className="h-4 w-4 text-sky-600" />}
              />
              <KpiCard
                title={t.dashboard.actualReceived}
                value={formatINR(kpis.actualCollectionReceived)}
                tone="success"
                icon={<IndianRupee className="h-4 w-4 text-emerald-600" />}
              />
              <KpiCard
                title={t.dashboard.remainingRepayment}
                value={formatINR(kpis.remainingContractualRepayment)}
                tone="warning"
                icon={<Landmark className="h-4 w-4 text-amber-600" />}
              />
              <KpiCard
                title={t.dashboard.todayExpected}
                value={formatINR(kpis.todayExpectedCollection)}
                sub={`${t.dashboard.todayActual}: ${formatINR(kpis.todayActualCollection)}`}
                icon={<IndianRupee className="h-4 w-4 text-primary" />}
              />
              <KpiCard
                title={t.dashboard.missedAndPartial}
                value={`${kpis.missedCount} / ${kpis.partialCount}`}
                sub={`${t.dashboard.pendingTelegram}: ${kpis.pendingTelegramEntries} | ${t.dashboard.duplicateAlerts}: ${kpis.duplicateAlerts} | ${t.dashboard.processingErrors}: ${kpis.processingErrors}`}
                tone={kpis.duplicateAlerts > 0 || kpis.processingErrors > 0 ? "danger" : "neutral"}
                icon={<AlertTriangle className="h-4 w-4 text-rose-600" />}
              />
            </div>

            {/* Daily Trend Bar Chart */}
            <Card>
              <CardHeader>
                <CardTitle>{t.dashboard.dailyTrend}</CardTitle>
              </CardHeader>
              <CardContent>
                {trends.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.common.noData}</p>
                ) : (
                  <div className="space-y-3">
                    {trends.map((row) => (
                      <div key={row.date} className="space-y-1 text-xs">
                        <div className="flex justify-between font-medium text-slate-700">
                          <span>{formatDateDDMMYYYY(row.date)}</span>
                          <span>
                            {lang === "mr" ? "अपेक्षित" : "Exp"}: {formatINR(row.expected)} |{" "}
                            {lang === "mr" ? "जमा" : "Act"}:{" "}
                            <strong className="text-emerald-700">{formatINR(row.actual)}</strong>
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div className="relative h-full w-full">
                            <div
                              className="absolute left-0 top-0 h-full bg-slate-300"
                              style={{ width: `${Math.min(100, (row.expected / maxTrend) * 100)}%` }}
                            />
                            <div
                              className="absolute left-0 top-0 h-full bg-emerald-600"
                              style={{ width: `${Math.min(100, (row.actual / maxTrend) * 100)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>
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
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-xs font-medium text-slate-600">{title}</CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        <div className="text-xl font-bold text-slate-900">{value}</div>
        {sub && <p className="mt-1 text-[11px] text-slate-500">{sub}</p>}
      </CardContent>
    </Card>
  );
}

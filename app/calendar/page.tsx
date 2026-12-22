"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { getTodayIST, formatDateDDMMYYYY } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { Customer } from "@/types/database";
import { Award, CheckCircle2, Users, XCircle } from "lucide-react";

interface CalendarSched {
  id: string;
  loan_id: string;
  customer_id: string;
  scheduled_date: string;
  expected_amount: number;
  actual_received_amount: number;
  status: string;
  loans?: { loan_code: string; term_number?: number; status?: string };
  customers?: { customer_code: string; full_name: string };
}

interface CalendarClosure {
  id: string;
  loan_id: string;
  customer_id: string;
  closure_type: string;
  closure_date: string;
  settlement_amount_received?: number;
  adjustment_amount?: number;
  loans?: {
    loan_code: string;
    term_number?: number;
    principal_amount?: number;
    total_actual_received?: number;
    remaining_contractual_repayment?: number;
  };
  customers?: { full_name: string; customer_code?: string };
}

interface CalendarApproval {
  collection_date: string;
  status: string;
  received_count: number;
  not_received_count: number;
  total_collected: number;
}

export default function CalendarPage() {
  const { lang, t } = useLanguage();
  const today = getTodayIST();
  const [month, setMonth] = useState(today.slice(5, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedDate, setSelectedDate] = useState(today);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [schedules, setSchedules] = useState<CalendarSched[]>([]);
  const [closures, setClosures] = useState<CalendarClosure[]>([]);
  const [approvals, setApprovals] = useState<CalendarApproval[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [custRes, calRes] = await Promise.all([
        fetch("/api/customers?status=ACTIVE"),
        fetch(
          `/api/calendar?year=${year}&month=${month}${
            selectedCustomerId ? `&customerId=${selectedCustomerId}` : ""
          }`
        ),
      ]);
      if (custRes.ok) {
        const c = await custRes.json();
        setCustomers(c.customers ?? []);
      }
      if (calRes.ok) {
        const cal = await calRes.json();
        setSchedules(cal.schedules ?? []);
        setClosures(cal.closures ?? []);
        setApprovals(cal.approvals ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [year, month, selectedCustomerId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const approvalMap = new Map(approvals.map((a) => [a.collection_date, a]));

  const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
  const dayCells = Array.from({ length: daysInMonth }, (_, i) => {
    const dayStr = String(i + 1).padStart(2, "0");
    const iso = `${year}-${month}-${dayStr}`;
    const dayScheds = schedules.filter((s) => s.scheduled_date === iso && s.status !== "CANCELLED");
    const dayClosures = closures.filter((c) => c.closure_date === iso);
    const approval = approvalMap.get(iso);

    const paidCount = dayScheds.filter((s) => Number(s.actual_received_amount) > 0).length;
    const unpaidCount = dayScheds.filter((s) => Number(s.actual_received_amount) === 0).length;
    const totalDueCount = dayScheds.length;
    const totalRec = dayScheds.reduce((a, s) => a + Number(s.actual_received_amount), 0);
    const closureSettlementTotal = dayClosures.reduce(
      (a, c) => a + Number(c.settlement_amount_received ?? 0),
      0
    );

    let colorClass = "bg-white border-slate-200";
    if (dayClosures.length > 0 && totalDueCount === 0) {
      colorClass = "bg-sky-50 border-sky-400";
    } else if (dayScheds.some((s) => s.status === "MISSED")) {
      colorClass = "bg-rose-50 border-rose-400";
    } else if (dayScheds.some((s) => s.status === "PARTIALLY_PAID")) {
      colorClass = "bg-amber-50 border-amber-400";
    } else if (totalDueCount > 0 && paidCount === totalDueCount) {
      colorClass = "bg-emerald-50 border-emerald-400";
    } else if (totalDueCount > 0) {
      colorClass = "bg-slate-100 border-slate-300";
    }

    return {
      iso,
      dayNum: i + 1,
      dayScheds,
      dayClosures,
      paidCount,
      unpaidCount,
      totalDueCount,
      completedCount: dayClosures.length,
      totalRec,
      closureSettlementTotal,
      isApproved: approval?.status === "APPROVED",
      colorClass,
    };
  });

  const selectedDayRows = schedules.filter(
    (s) => s.scheduled_date === selectedDate && s.status !== "CANCELLED"
  );
  const selectedDayClosures = closures.filter((c) => c.closure_date === selectedDate);
  const selectedDayPaidCount = selectedDayRows.filter(
    (s) => Number(s.actual_received_amount) > 0
  ).length;
  const selectedDayUnpaidCount = selectedDayRows.filter(
    (s) => Number(s.actual_received_amount) === 0
  ).length;
  const selectedDayTotalCollected = selectedDayRows.reduce(
    (a, s) => a + Number(s.actual_received_amount),
    0
  );

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.calendar.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">{t.calendar.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 w-24">
              {Array.from({ length: 12 }, (_, idx) => {
                const m = String(idx + 1).padStart(2, "0");
                return (
                  <option key={m} value={m}>
                    {m}
                  </option>
                );
              })}
            </Select>
            <Input
              type="number"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="h-9 w-24"
            />
            <Select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="h-9 w-48"
            >
              <option value="">{t.calendar.allCustomersDaily}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.customer_code})
                </option>
              ))}
            </Select>
            <Button size="sm" onClick={loadData} className="h-9">
              {t.common.filter}
            </Button>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="rounded border border-emerald-400 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
            {t.calendar.legendPaid}
          </span>
          <span className="rounded border border-amber-400 bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
            {t.calendar.legendPartial}
          </span>
          <span className="rounded border border-rose-400 bg-rose-50 px-2 py-0.5 font-medium text-rose-800">
            {t.calendar.legendMissed}
          </span>
          <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
            {t.calendar.legendPending}
          </span>
          <span className="rounded border border-sky-400 bg-sky-50 px-2 py-0.5 font-medium text-sky-800">
            {t.calendar.legendClosure}
          </span>
        </div>

        {/* Month Grid */}
        <Card>
          <CardContent className="p-2.5 sm:p-4">
            {loading ? (
              <p className="text-sm text-slate-500">{t.common.loading}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-7">
                {dayCells.map((cell) => (
                  <button
                    type="button"
                    key={cell.iso}
                    onClick={() => setSelectedDate(cell.iso)}
                    className={`flex min-h-[96px] flex-col justify-between rounded-lg border p-2 text-left transition ${cell.colorClass} ${
                      selectedDate === cell.iso ? "ring-2 ring-primary" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span>{cell.dayNum}</span>
                      <div className="flex items-center gap-1">
                        {cell.completedCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-sky-600 px-1 py-0.5 text-[9px] font-bold text-white">
                            <Award className="h-2.5 w-2.5" />
                            {cell.completedCount}
                          </span>
                        )}
                        {cell.isApproved && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                      </div>
                    </div>

                    <div className="space-y-0.5 text-[10px] sm:text-[11px]">
                      {cell.totalDueCount > 0 && (
                        <>
                          <p className="flex items-center gap-1 font-semibold text-emerald-800">
                            <Users className="h-3 w-3 shrink-0" />
                            <span>
                              {lang === "mr" ? "जमा" : "Paid"}: {cell.paidCount}/{cell.totalDueCount}
                            </span>
                          </p>
                          {cell.unpaidCount > 0 && (
                            <p className="flex items-center gap-1 font-semibold text-rose-700">
                              <XCircle className="h-3 w-3 shrink-0" />
                              <span>
                                {lang === "mr" ? "बाकी" : "Unpaid"}: {cell.unpaidCount}
                              </span>
                            </p>
                          )}
                        </>
                      )}
                      {cell.totalRec > 0 && (
                        <p className="font-bold text-emerald-700">{formatINR(cell.totalRec)}</p>
                      )}
                      {cell.closureSettlementTotal > 0 && (
                        <p className="text-[10px] font-bold text-sky-800">
                          {lang === "mr" ? "बंद:" : "Close:"} {formatINR(cell.closureSettlementTotal)}
                        </p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Loans Completed / Preclosed on Selected Date */}
        {selectedDayClosures.length > 0 && (
          <Card className="border-2 border-sky-300 bg-sky-50/50">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-sky-950">
                <Award className="h-5 w-5 text-sky-600" />
                {formatDateDDMMYYYY(selectedDate)} —{" "}
                {lang === "mr"
                  ? `पूर्ण / बंद झालेली कर्जे (${selectedDayClosures.length})`
                  : `Loans Completed / Closed (${selectedDayClosures.length})`}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {selectedDayClosures.map((c) => {
                const cust = Array.isArray(c.customers) ? c.customers[0] : c.customers;
                const loan = Array.isArray(c.loans) ? c.loans[0] : c.loans;
                return (
                  <Link
                    key={c.id}
                    href={`/loans?customerId=${c.customer_id}&loanId=${c.loan_id}`}
                    className="flex items-center justify-between rounded-md border border-sky-200 bg-white p-3 hover:border-sky-400"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900">{cust?.full_name ?? "-"}</p>
                      <p className="font-mono text-xs text-primary">{loan?.loan_code ?? "-"}</p>
                    </div>
                    <div className="text-right">
                      <span className="rounded bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-900">
                        {c.closure_type}
                      </span>
                      {Number(c.settlement_amount_received ?? 0) > 0 && (
                        <p className="mt-1 text-xs font-bold text-emerald-700">
                          {lang === "mr" ? "बंद रक्कम:" : "Closed:"} {formatINR(Number(c.settlement_amount_received))}
                        </p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </CardContent>
          </Card>
        )}

        {/* Selected Date Detail */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base">
                {formatDateDDMMYYYY(selectedDate)} —{" "}
                <span className="text-emerald-700">
                  {lang === "mr" ? "जमा" : "Paid"}: {selectedDayPaidCount}
                </span>{" "}
                |{" "}
                <span className="text-rose-700">
                  {lang === "mr" ? "अप्राप्त/बाकी" : "Unpaid"}: {selectedDayUnpaidCount}
                </span>{" "}
                |{" "}
                <span className="text-sky-700">
                  {lang === "mr" ? "पूर्ण कर्जे" : "Done"}: {selectedDayClosures.length}
                </span>{" "}
                ({formatINR(selectedDayTotalCollected)})
              </CardTitle>
            </div>
            <Link href={`/collections?date=${selectedDate}`}>
              <Button size="sm" variant="outline">
                {t.collections.title} ({formatDateDDMMYYYY(selectedDate)})
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">{t.customers.fullName}</th>
                  <th className="px-4 py-2.5">{t.loans.loanId}</th>
                  <th className="px-4 py-2.5">{t.loans.expectedDaily}</th>
                  <th className="px-4 py-2.5">{t.loans.actualReceived}</th>
                  <th className="px-4 py-2.5">{t.common.status}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {selectedDayRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-4 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  selectedDayRows.map((row) => (
                    <tr key={row.id} className={row.status === "MISSED" ? "bg-rose-50/50" : ""}>
                      <td className="px-4 py-2.5 font-medium">
                        <Link
                          href={`/loans?customerId=${row.customer_id}&loanId=${row.loan_id}`}
                          className="font-semibold hover:underline"
                        >
                          {row.customers?.full_name}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-primary">
                        {row.loans?.loan_code}
                      </td>
                      <td className="px-4 py-2.5">{formatINR(row.expected_amount)}</td>
                      <td className="px-4 py-2.5 font-semibold text-emerald-700">
                        {formatINR(row.actual_received_amount)}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={row.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

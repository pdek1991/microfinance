"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { getTodayIST, formatDateDDMMYYYY } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { Customer } from "@/types/database";

interface CalendarSched {
  id: string;
  loan_id: string;
  customer_id: string;
  scheduled_date: string;
  expected_amount: number;
  actual_received_amount: number;
  status: string;
  loans?: { loan_code: string };
  customers?: { customer_code: string; full_name: string };
}

interface CalendarClosure {
  id: string;
  loan_id: string;
  closure_type: string;
  closure_date: string;
  loans?: { loan_code: string };
  customers?: { full_name: string };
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
      }
    } finally {
      setLoading(false);
    }
  }, [year, month, selectedCustomerId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Build days in selected month
  const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
  const dayCells = Array.from({ length: daysInMonth }, (_, i) => {
    const dayStr = String(i + 1).padStart(2, "0");
    const iso = `${year}-${month}-${dayStr}`;
    const dayScheds = schedules.filter((s) => s.scheduled_date === iso);
    const dayClosures = closures.filter((c) => c.closure_date === iso);

    // Determine color strictly from actual transaction status
    let colorClass = "bg-white border-slate-200";
    if (dayClosures.length > 0) {
      colorClass = "bg-sky-50 border-sky-400";
    } else if (dayScheds.some((s) => s.status === "MISSED")) {
      colorClass = "bg-rose-50 border-rose-400";
    } else if (dayScheds.some((s) => s.status === "PARTIALLY_PAID")) {
      colorClass = "bg-amber-50 border-amber-400";
    } else if (dayScheds.length > 0 && dayScheds.every((s) => s.status === "PAID")) {
      colorClass = "bg-emerald-50 border-emerald-400";
    } else if (dayScheds.length > 0) {
      colorClass = "bg-slate-100 border-slate-300";
    }

    return { iso, dayNum: i + 1, dayScheds, dayClosures, colorClass };
  });

  const selectedDayRows = schedules.filter((s) => s.scheduled_date === selectedDate);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.calendar.title}</h1>
            <p className="text-sm text-slate-500">{t.calendar.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-28">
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
              className="w-24"
            />
            <Select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="w-56"
            >
              <option value="">{t.calendar.allCustomersDaily}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customer_code} - {c.full_name}
                </option>
              ))}
            </Select>
            <Button size="sm" onClick={loadData}>
              {t.common.filter}
            </Button>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-3 text-xs">
          <span className="rounded border border-emerald-400 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800">
            {t.calendar.legendPaid}
          </span>
          <span className="rounded border border-amber-400 bg-amber-50 px-2.5 py-1 font-medium text-amber-800">
            {t.calendar.legendPartial}
          </span>
          <span className="rounded border border-rose-400 bg-rose-50 px-2.5 py-1 font-medium text-rose-800">
            {t.calendar.legendMissed}
          </span>
          <span className="rounded border border-slate-300 bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
            {t.calendar.legendPending}
          </span>
          <span className="rounded border border-sky-400 bg-sky-50 px-2.5 py-1 font-medium text-sky-800">
            {t.calendar.legendClosure}
          </span>
        </div>

        {/* Month Grid */}
        <Card>
          <CardContent className="p-4">
            {loading ? (
              <p className="text-sm text-slate-500">{t.common.loading}</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">
                {dayCells.map((cell) => {
                  const totalRec = cell.dayScheds.reduce(
                    (a, s) => a + Number(s.actual_received_amount),
                    0
                  );
                  return (
                    <button
                      type="button"
                      key={cell.iso}
                      onClick={() => setSelectedDate(cell.iso)}
                      className={`flex min-h-[78px] flex-col justify-between rounded-md border p-2 text-left transition ${cell.colorClass} ${
                        selectedDate === cell.iso ? "ring-2 ring-primary" : ""
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>{cell.dayNum}</span>
                        {cell.dayScheds.length > 0 && (
                          <span className="text-[10px] text-slate-600">{cell.dayScheds.length}</span>
                        )}
                      </div>
                      <div className="text-[11px]">
                        {totalRec > 0 && (
                          <p className="font-semibold text-emerald-700">{formatINR(totalRec)}</p>
                        )}
                        {cell.dayClosures.length > 0 && (
                          <p className="font-semibold text-sky-700">
                            {lang === "mr" ? "बंद/इव्हेंट" : "Closure"}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Selected Date Detail */}
        <Card>
          <CardHeader>
            <CardTitle>
              {t.calendar.allCustomersDaily} — {formatDateDDMMYYYY(selectedDate)}
            </CardTitle>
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
                    <tr key={row.id}>
                      <td className="px-4 py-2.5 font-medium">
                        {row.customers?.full_name} ({row.customers?.customer_code})
                      </td>
                      <td className="px-4 py-2.5">
                        <Link href={`/loans/${row.loan_id}/ledger`} className="font-mono text-primary hover:underline">
                          {row.loans?.loan_code}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5">{formatINR(row.expected_amount)}</td>
                      <td className="px-4 py-2.5 font-semibold text-emerald-700">
                        {formatINR(row.actual_received_amount)}
                      </td>
                      <td className="px-4 py-2.5">{row.status}</td>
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

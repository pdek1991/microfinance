"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { getTodayIST } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { CollectionSchedule, Profile } from "@/types/database";
import { CalendarPlus, Check, XCircle, AlertTriangle } from "lucide-react";

export default function DailyCollectionsPage() {
  const { lang, t } = useLanguage();
  const [date, setDate] = useState(getTodayIST());
  const [schedules, setSchedules] = useState<CollectionSchedule[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err" | "warn"; text: string } | null>(null);

  const loadCollections = useCallback(async () => {
    setLoading(true);
    try {
      const [colRes, meRes] = await Promise.all([
        fetch(`/api/collections?date=${encodeURIComponent(date)}`),
        fetch("/api/auth/me"),
      ]);
      if (colRes.ok) {
        const data = await colRes.json();
        const rows: CollectionSchedule[] = data.schedules ?? [];
        setSchedules(rows);
        const initAmounts: Record<string, string> = {};
        for (const r of rows) {
          initAmounts[r.id] = String(r.expected_amount);
        }
        setAmounts(initAmounts);
      }
      if (meRes.ok) {
        const me = await meRes.json();
        setProfile(me.profile);
      }
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    loadCollections();
  }, [loadCollections]);

  const handleGenerate = async () => {
    setFeedback(null);
    const res = await fetch("/api/collections", { method: "POST", body: "{}" });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        lang === "mr"
          ? `वेळापत्रक अद्ययावत झाले (${data.generatedRows} नवीन नोंदी).`
          : `Schedules synchronized (${data.generatedRows} new rows).`,
    });
    loadCollections();
  };

  const handlePay = async (sched: CollectionSchedule, isAdditional = false, reason = "") => {
    setFeedback(null);
    const amount = Number(amounts[sched.id] ?? sched.expected_amount);
    const res = await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: sched.loan_id,
        payment_date: date,
        amount,
        payment_mode: "CASH",
        payment_channel: "WEB",
        is_additional_payment: isAdditional,
        additional_payment_reason: reason || null,
      }),
    });
    const data = await res.json();
    if (res.status === 409 && !isAdditional) {
      if (profile?.role === "ADMIN") {
        const confirmExtra = window.prompt(
          lang === "mr"
            ? `${data.message_mr}\nअतिरिक्त पेमेंट म्हणून मंजूर करायचे असल्यास कारण लिहा:`
            : `${data.message}\nEnter reason to approve Additional Same-Day Payment:`
        );
        if (confirmExtra && confirmExtra.trim()) {
          await handlePay(sched, true, confirmExtra.trim());
          return;
        }
      }
      setFeedback({ type: "warn", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        lang === "mr"
          ? `पेमेंट जमा: ${formatINR(amount)} (${data.transaction.txn_code})`
          : `Payment posted: ${formatINR(amount)} (${data.transaction.txn_code})`,
    });
    loadCollections();
  };

  const handleMarkMissed = async (schedId: string, action: "MARK_MISSED" | "KEEP_PENDING") => {
    setFeedback(null);
    const res = await fetch("/api/collections", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schedule_id: schedId, action }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    loadCollections();
  };

  const canWrite = profile?.role === "ADMIN" || profile?.role === "STAFF";
  const totalExpected = schedules
    .filter((s) => s.status !== "CANCELLED")
    .reduce((a, s) => a + Number(s.expected_amount), 0);
  const totalCollected = schedules.reduce((a, s) => a + Number(s.actual_received_amount), 0);
  const pendingCount = schedules.filter((s) => s.status === "PENDING").length;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.collections.title}</h1>
            <p className="text-sm text-slate-500">{t.collections.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-40"
            />
            {canWrite && (
              <Button variant="secondary" onClick={handleGenerate} className="gap-1.5">
                <CalendarPlus className="h-4 w-4" />
                {t.collections.generateTodaySchedules}
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader className="pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.expectedToday}</CardTitle>
            </CardHeader>
            <CardContent className="text-xl font-bold">{formatINR(totalExpected)}</CardContent>
          </Card>
          <Card className="border-l-4 border-l-emerald-500">
            <CardHeader className="pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.collectedToday}</CardTitle>
            </CardHeader>
            <CardContent className="text-xl font-bold text-emerald-700">{formatINR(totalCollected)}</CardContent>
          </Card>
          <Card className="border-l-4 border-l-amber-500">
            <CardHeader className="pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.pendingCount}</CardTitle>
            </CardHeader>
            <CardContent className="text-xl font-bold">{pendingCount}</CardContent>
          </Card>
        </div>

        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-md border px-4 py-2.5 text-sm ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : feedback.type === "warn"
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {feedback.type === "warn" && <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3">{t.customers.fullName}</th>
                  <th className="px-3 py-3">{t.loans.loanId}</th>
                  <th className="px-3 py-3">{t.loans.collectionDay}</th>
                  <th className="px-3 py-3">{t.loans.expectedDaily}</th>
                  <th className="px-3 py-3">{t.loans.actualReceived}</th>
                  <th className="px-3 py-3">{t.common.status}</th>
                  {canWrite && <th className="px-3 py-3">{t.common.amount}</th>}
                  {canWrite && <th className="px-3 py-3">{t.common.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : schedules.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  schedules.map((s) => {
                    const cust = Array.isArray(s.customers) ? s.customers[0] : s.customers;
                    const loan = Array.isArray(s.loans) ? s.loans[0] : s.loans;
                    return (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5">
                          <Link href={`/customers/${s.customer_id}`} className="font-semibold hover:underline">
                            {cust?.full_name ?? "-"}
                          </Link>
                          <div className="font-mono text-[11px] text-slate-500">{cust?.customer_code}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Link href={`/loans/${s.loan_id}/ledger`} className="font-mono font-semibold text-primary hover:underline">
                            {loan?.loan_code}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5 text-center">{s.day_number}</td>
                        <td className="px-3 py-2.5">{formatINR(s.expected_amount)}</td>
                        <td className="px-3 py-2.5 font-semibold text-emerald-700">
                          {formatINR(s.actual_received_amount)}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={s.status} />
                        </td>
                        {canWrite && (
                          <td className="px-3 py-2.5">
                            {loan?.status === "ACTIVE" && s.status !== "CANCELLED" && (
                              <Input
                                type="number"
                                min="1"
                                step="0.01"
                                value={amounts[s.id] ?? ""}
                                onChange={(e) => setAmounts({ ...amounts, [s.id]: e.target.value })}
                                className="h-7 w-24 text-xs"
                              />
                            )}
                          </td>
                        )}
                        {canWrite && (
                          <td className="px-3 py-2.5">
                            {loan?.status === "ACTIVE" && s.status !== "CANCELLED" && (
                              <div className="flex flex-wrap gap-1.5">
                                <Button
                                  size="sm"
                                  variant="success"
                                  className="h-7 px-2 text-xs gap-1"
                                  onClick={() => handlePay(s)}
                                >
                                  <Check className="h-3 w-3" />
                                  {t.collections.recordPayment}
                                </Button>
                                {Number(s.actual_received_amount) === 0 && s.status === "PENDING" && (
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    className="h-7 px-2 text-xs gap-1"
                                    onClick={() => handleMarkMissed(s.id, "MARK_MISSED")}
                                  >
                                    <XCircle className="h-3 w-3" />
                                    {t.collections.markMissed}
                                  </Button>
                                )}
                                {s.status === "MISSED" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs"
                                    onClick={() => handleMarkMissed(s.id, "KEEP_PENDING")}
                                  >
                                    {t.collections.keepPending}
                                  </Button>
                                )}
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { LoanReconciliation } from "@/lib/calculations/reconciliation";
import type {
  CollectionSchedule,
  DailyCollectionApproval,
  Loan,
} from "@/types/database";
import {
  Check,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Plus,
  Clock,
  Send,
} from "lucide-react";

interface EnrichedSchedule extends CollectionSchedule {
  reconciliation?: LoanReconciliation | null;
}

function DailyCollectionsInner() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const searchParams = useSearchParams();
  const initialDate = searchParams.get("date") || getTodayIST();

  const [date, setDate] = useState(initialDate);
  const [schedules, setSchedules] = useState<EnrichedSchedule[]>([]);
  const [approval, setApproval] = useState<DailyCollectionApproval | null>(null);
  const [activeLoans, setActiveLoans] = useState<Loan[]>([]);
  const [unapprovedDates, setUnapprovedDates] = useState<
    Array<{ date: string; activeCount: number; expectedTotal: number }>
  >([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [editedFlags, setEditedFlags] = useState<Record<string, boolean>>({});
  const [filterMode, setFilterMode] = useState<"ALL" | "PENDING" | "PAID" | "MISSED">("ALL");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err" | "warn"; text: string } | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [manualLoanId, setManualLoanId] = useState("");
  const [manualAmount, setManualAmount] = useState("");
  const [manualNotes, setManualNotes] = useState("");

  useEffect(() => {
    const pDate = searchParams.get("date");
    if (pDate) setDate(pDate);
  }, [searchParams]);

  const loadCollections = useCallback(async () => {
    setLoading(true);
    try {
      const colRes = await fetch(`/api/collections?date=${encodeURIComponent(date)}`);
      if (colRes.ok) {
        const data = await colRes.json();
        const rows: EnrichedSchedule[] = data.schedules ?? [];
        setSchedules(rows);
        setApproval(data.approval ?? null);
        setActiveLoans(data.activeLoans ?? []);
        setUnapprovedDates(data.unapprovedDates ?? []);
        if (data.activeLoans?.[0] && !manualLoanId) {
          setManualLoanId(data.activeLoans[0].id);
          setManualAmount(String(data.activeLoans[0].daily_installment));
        }

        const initAmounts: Record<string, string> = {};
        for (const r of rows) {
          if (Number(r.actual_received_amount) > 0) {
            initAmounts[r.id] = String(r.actual_received_amount);
          } else if (r.status === "MISSED") {
            initAmounts[r.id] = "0";
          } else {
            initAmounts[r.id] = String(r.expected_amount);
          }
        }
        setAmounts(initAmounts);
        setEditedFlags({});
      }
    } finally {
      setLoading(false);
    }
  }, [date, manualLoanId]);

  useEffect(() => {
    loadCollections();
  }, [loadCollections]);

  const handleAmountChange = (schedId: string, val: string) => {
    setAmounts((prev) => ({ ...prev, [schedId]: val }));
    setEditedFlags((prev) => ({ ...prev, [schedId]: true }));
  };

  const handleSaveSingle = async (sched: EnrichedSchedule, forcedAmount?: number) => {
    setFeedback(null);
    const amount = forcedAmount !== undefined ? forcedAmount : Number(amounts[sched.id] ?? sched.expected_amount);
    const isAuto = forcedAmount === undefined && !editedFlags[sched.id] && sched.status === "PENDING";

    const res = await fetch("/api/collections/entry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: sched.loan_id,
        collection_date: date,
        amount,
        payment_mode: "CASH",
        is_auto: isAuto,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        amount === 0
          ? lang === "mr"
            ? "अप्राप्त (₹0) नोंदवले व डॅशबोर्डवर हायलाइट केले."
            : "Marked Not Received (₹0) and highlighted on dashboard."
          : lang === "mr"
          ? `रक्कम ${formatINR(amount)} जतन केली.`
          : `Saved ${formatINR(amount)}.`,
    });
    loadCollections();
  };

  const handleApproveDay = async () => {
    setFeedback(null);
    setSubmitting(true);
    try {
      const activeRows = schedules.filter((s) => s.status !== "CANCELLED");
      const entries = activeRows.map((s) => {
        const val = Number(amounts[s.id] ?? 0);
        return {
          loan_id: s.loan_id,
          amount: Number.isFinite(val) && val >= 0 ? val : 0,
          payment_mode: "CASH" as const,
          is_auto: !editedFlags[s.id] && s.status === "PENDING" && val > 0,
        };
      });

      const res = await fetch("/api/collections/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          collection_date: date,
          entries,
          lang,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
        return;
      }

      const tgInfo = data.telegram;
      const tgText =
        tgInfo?.status === "SENT"
          ? lang === "mr"
            ? " Telegram वर रंगीत PDF अहवाल पाठवला!"
            : " Colorful PDF report sent to Telegram!"
          : tgInfo?.status === "NOT_CONFIGURED"
          ? lang === "mr"
            ? " (टीप: Telegram Bot Token/Chat ID कॉन्फिगर केलेले नाही)"
            : " (Note: Telegram bot env/settings not configured)"
          : tgInfo?.status === "FAILED"
          ? ` (Telegram: ${tgInfo.message})`
          : "";

      setFeedback({
        type: tgInfo?.status === "FAILED" ? "warn" : "ok",
        text:
          (lang === "mr"
            ? `${formatDateDDMMYYYY(date)} ची दैनिक वसुली मंजूर व जतन झाली!`
            : `Daily collection for ${formatDateDDMMYYYY(date)} approved and saved!`) + tgText,
      });
      loadCollections();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendTelegram = async () => {
    setFeedback(null);
    setSendingTelegram(true);
    try {
      const res = await fetch("/api/telegram/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: date, to: date, scope: "all", lang }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.message });
        return;
      }
      const tg = data.telegram;
      setFeedback({
        type: tg.status === "SENT" ? "ok" : "warn",
        text: tg.message,
      });
    } finally {
      setSendingTelegram(false);
    }
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualLoanId) return;
    setFeedback(null);
    const res = await fetch("/api/collections/entry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: manualLoanId,
        collection_date: date,
        amount: Number(manualAmount),
        payment_mode: "CASH",
        is_auto: false,
        notes: manualNotes || "Manual collection entry",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        lang === "mr"
          ? `मॅन्युअल नोंद जतन झाली (${formatINR(Number(manualAmount))}).`
          : `Manual entry saved (${formatINR(Number(manualAmount))}).`,
    });
    setShowManual(false);
    setManualNotes("");
    loadCollections();
  };

  const isAdmin = profile?.role === "ADMIN";
  const activeSchedules = schedules.filter((s) => s.status !== "CANCELLED");

  const totalExpected = activeSchedules.reduce((a, s) => a + Number(s.expected_amount), 0);
  const totalDraftOrCollected = activeSchedules.reduce(
    (a, s) => a + (Number(amounts[s.id] ?? s.actual_received_amount) || 0),
    0
  );
  const pendingRows = activeSchedules.filter((s) => s.status === "PENDING");
  const notReceivedRows = activeSchedules.filter((s) => s.status === "MISSED");

  const filteredSchedules = activeSchedules.filter((s) => {
    if (filterMode === "ALL") return true;
    if (filterMode === "PENDING") return s.status === "PENDING";
    if (filterMode === "PAID") return s.status === "PAID" || s.status === "PARTIALLY_PAID";
    if (filterMode === "MISSED") return s.status === "MISSED";
    return true;
  });

  return (
    <AppShell>
      <div className="space-y-4">
        {/* Header & Date Selector */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.collections.title}</h1>
              {approval?.status === "APPROVED" ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {t.collections.approvedBadge}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                  <Clock className="h-3.5 w-3.5" />
                  {t.collections.pendingApprovalBadge}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 sm:text-sm">{t.collections.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-10 w-40 text-sm"
            />
            {isAdmin && (
              <Button
                variant="outline"
                onClick={() => setShowManual(!showManual)}
                className="h-10 gap-1.5"
              >
                <Plus className="h-4 w-4" />
                {t.collections.addManualEntry}
              </Button>
            )}
            {isAdmin && approval?.status === "APPROVED" && (
              <Button
                variant="outline"
                disabled={sendingTelegram}
                onClick={handleSendTelegram}
                className="h-10 gap-1.5 border-sky-300 text-sky-700 hover:bg-sky-50"
              >
                <Send className="h-4 w-4" />
                {sendingTelegram ? t.common.loading : t.reports.sendToTelegram}
              </Button>
            )}
          </div>
        </div>

        {/* Unapproved Dates Quick Pills */}
        {unapprovedDates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs">
            <span className="font-bold text-amber-900">
              {lang === "mr" ? "मंजुरी बाकी तारखा:" : "Unapproved Dates:"}
            </span>
            {unapprovedDates.map((u) => (
              <Button
                key={u.date}
                size="sm"
                variant={u.date === date ? "default" : "outline"}
                onClick={() => setDate(u.date)}
                className="h-7 px-2.5 text-xs"
              >
                {formatDateDDMMYYYY(u.date)}
              </Button>
            ))}
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card>
            <CardHeader className="px-3 pt-3 pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.expectedToday}</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-3 text-lg font-bold">{formatINR(totalExpected)}</CardContent>
          </Card>
          <Card className="border-l-4 border-l-emerald-500">
            <CardHeader className="px-3 pt-3 pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.collectedToday}</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-3 text-lg font-bold text-emerald-700">
              {formatINR(totalDraftOrCollected)}
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-amber-500">
            <CardHeader className="px-3 pt-3 pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.pendingCount}</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-3 text-lg font-bold">{pendingRows.length}</CardContent>
          </Card>
          <Card className="border-l-4 border-l-rose-500">
            <CardHeader className="px-3 pt-3 pb-1">
              <CardTitle className="text-xs text-slate-500">{t.collections.notReceivedCount}</CardTitle>
            </CardHeader>
            <CardContent className="px-3 pb-3 text-lg font-bold text-rose-700">
              {notReceivedRows.length}
            </CardContent>
          </Card>
        </div>

        {/* Pending Users Summary Strip */}
        {pendingRows.length > 0 && (
          <Card className="border-amber-200 bg-amber-50/50">
            <CardContent className="p-3 text-xs">
              <p className="mb-1.5 font-bold text-amber-900">
                {t.collections.pendingUsersTitle} ({pendingRows.length}):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {pendingRows.map((p) => {
                  const cust = Array.isArray(p.customers) ? p.customers[0] : p.customers;
                  return (
                    <span
                      key={p.id}
                      className="rounded border border-amber-300 bg-white px-2 py-0.5 font-medium text-slate-800"
                    >
                      {cust?.full_name ?? "-"} ({formatINR(p.expected_amount)})
                    </span>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Admin Manual Entry Card */}
        {isAdmin && showManual && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t.collections.addManualEntry}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleManualAdd} className="grid gap-3 sm:grid-cols-4">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">{t.customers.fullName}</label>
                  <Select
                    value={manualLoanId}
                    onChange={(e) => {
                      setManualLoanId(e.target.value);
                      const l = activeLoans.find((x) => x.id === e.target.value);
                      if (l) setManualAmount(String(l.daily_installment));
                    }}
                    className="h-10"
                  >
                    {activeLoans.map((l) => {
                      const c = Array.isArray(l.customers) ? l.customers[0] : l.customers;
                      return (
                        <option key={l.id} value={l.id}>
                          {c?.full_name} — {l.loan_code} ({formatINR(l.daily_installment)}/d)
                        </option>
                      );
                    })}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.common.amount}</label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={manualAmount}
                    onChange={(e) => setManualAmount(e.target.value)}
                    className="h-10"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.common.notes}</label>
                  <Input
                    value={manualNotes}
                    onChange={(e) => setManualNotes(e.target.value)}
                    className="h-10"
                  />
                </div>
                <div className="flex gap-2 sm:col-span-4">
                  <Button type="submit">{t.common.save}</Button>
                  <Button type="button" variant="outline" onClick={() => setShowManual(false)}>
                    {t.common.cancel}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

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

        {/* Filter Pills + Sticky Approve Button */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: "ALL", label: `${lang === "mr" ? "सर्व" : "All"} (${activeSchedules.length})` },
                { key: "PENDING", label: `${t.statuses.PENDING} (${pendingRows.length})` },
                {
                  key: "PAID",
                  label: `${t.statuses.PAID} (${
                    activeSchedules.filter((s) => s.status === "PAID" || s.status === "PARTIALLY_PAID")
                      .length
                  })`,
                },
                { key: "MISSED", label: `${t.statuses.MISSED} (${notReceivedRows.length})` },
              ] as const
            ).map((tab) => (
              <Button
                key={tab.key}
                size="sm"
                variant={filterMode === tab.key ? "default" : "outline"}
                onClick={() => setFilterMode(tab.key)}
                className="h-9 text-xs"
              >
                {tab.label}
              </Button>
            ))}
          </div>

          {isAdmin && activeSchedules.length > 0 && (
            <Button
              onClick={handleApproveDay}
              disabled={submitting}
              variant="success"
              className="h-10 gap-1.5 font-semibold"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting
                ? t.common.loading
                : `${t.collections.approveDay} (${formatDateDDMMYYYY(date)})`}
            </Button>
          )}
        </div>

        {/* Mobile & Tablet Cards View (< lg) */}
        <div className="grid gap-3 sm:grid-cols-2 lg:hidden">
          {loading ? (
            <p className="text-sm text-slate-500">{t.common.loading}</p>
          ) : filteredSchedules.length === 0 ? (
            <Card className="sm:col-span-2">
              <CardContent className="p-6 text-center text-sm text-slate-500">{t.common.noData}</CardContent>
            </Card>
          ) : (
            filteredSchedules.map((s) => {
              const cust = Array.isArray(s.customers) ? s.customers[0] : s.customers;
              const loan = Array.isArray(s.loans) ? s.loans[0] : s.loans;
              const isLastDay = loan && s.day_number === loan.duration_days;
              return (
                <Card key={s.id} className={s.status === "MISSED" ? "border-rose-300 bg-rose-50/40" : ""}>
                  <CardContent className="space-y-3 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link
                          href={`/loans?customerId=${s.customer_id}&loanId=${s.loan_id}`}
                          className="text-base font-bold text-slate-900 hover:underline"
                        >
                          {cust?.full_name ?? "-"}
                        </Link>
                        <p className="font-mono text-xs text-slate-500">
                          {loan?.loan_code} • Day {s.day_number}/{loan?.duration_days}
                          {isLastDay && (
                            <span className="ml-1 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                              {lang === "mr" ? "शेवटचा दिवस" : "Final Day"}
                            </span>
                          )}
                        </p>
                      </div>
                      <StatusBadge status={s.status} />
                    </div>

                    {s.reconciliation?.isMismatch && (
                      <div className="flex items-center gap-1 rounded bg-rose-100 px-2 py-1 text-[11px] font-semibold text-rose-800">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {lang === "mr" ? "विसंगती:" : "Mismatch:"} {s.reconciliation.differenceRupees >= 0 ? "+" : ""}
                          {formatINR(s.reconciliation.differenceRupees)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between rounded bg-slate-50 px-2.5 py-1.5 text-xs">
                      <span>
                        {t.loans.expectedDaily}: <strong>{formatINR(s.expected_amount)}</strong>
                      </span>
                      <span>
                        {t.loans.actualReceived}:{" "}
                        <strong className="text-emerald-700">{formatINR(s.actual_received_amount)}</strong>
                      </span>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={amounts[s.id] ?? ""}
                          onChange={(e) => handleAmountChange(s.id, e.target.value)}
                          className="h-10 flex-1 text-base font-semibold"
                        />
                        <Button
                          size="sm"
                          variant="success"
                          className="h-10 px-3"
                          onClick={() => handleSaveSingle(s)}
                        >
                          <Check className="mr-1 h-4 w-4" />
                          {t.collections.saveEntry}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-10 px-3"
                          onClick={() => handleSaveSingle(s, 0)}
                        >
                          0
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>

        {/* Desktop Table View */}
        <Card className="hidden lg:block">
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
                  {isAdmin && <th className="px-3 py-3">{t.common.amount}</th>}
                  {isAdmin && <th className="px-3 py-3">{t.common.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : filteredSchedules.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  filteredSchedules.map((s) => {
                    const cust = Array.isArray(s.customers) ? s.customers[0] : s.customers;
                    const loan = Array.isArray(s.loans) ? s.loans[0] : s.loans;
                    const isLastDay = loan && s.day_number === loan.duration_days;
                    return (
                      <tr
                        key={s.id}
                        className={s.status === "MISSED" ? "bg-rose-50/60" : "hover:bg-slate-50"}
                      >
                        <td className="px-3 py-2.5">
                          <Link
                            href={`/loans?customerId=${s.customer_id}&loanId=${s.loan_id}`}
                            className="text-sm font-bold text-slate-900 hover:underline"
                          >
                            {cust?.full_name ?? "-"}
                          </Link>
                          <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
                            <span>{cust?.customer_code}</span>
                            {s.reconciliation?.isMismatch && (
                              <span className="rounded bg-rose-100 px-1 py-0.5 font-sans text-[10px] font-bold text-rose-800">
                                Diff: {s.reconciliation.differenceRupees >= 0 ? "+" : ""}
                                {formatINR(s.reconciliation.differenceRupees)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-primary">
                          {loan?.loan_code}
                        </td>
                        <td className="px-3 py-2.5">
                          {s.day_number} / {loan?.duration_days}
                          {isLastDay && (
                            <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                              {lang === "mr" ? "शेवटचा" : "Last"}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">{formatINR(s.expected_amount)}</td>
                        <td className="px-3 py-2.5 font-bold text-emerald-700">
                          {formatINR(s.actual_received_amount)}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={s.status} />
                        </td>
                        {isAdmin && (
                          <td className="px-3 py-2.5">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              value={amounts[s.id] ?? ""}
                              onChange={(e) => handleAmountChange(s.id, e.target.value)}
                              className="h-8 w-24 text-xs font-semibold"
                            />
                          </td>
                        )}
                        {isAdmin && (
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              <Button
                                size="sm"
                                variant="success"
                                className="h-8 gap-1 px-2.5 text-xs"
                                onClick={() => handleSaveSingle(s)}
                              >
                                <Check className="h-3 w-3" />
                                {t.collections.saveEntry}
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                className="h-8 gap-1 px-2.5 text-xs"
                                onClick={() => handleSaveSingle(s, 0)}
                              >
                                <XCircle className="h-3 w-3" />
                                {t.collections.markNotReceived}
                              </Button>
                            </div>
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

export default function DailyCollectionsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm">Loading...</div>}>
      <DailyCollectionsInner />
    </Suspense>
  );
}

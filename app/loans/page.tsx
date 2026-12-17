"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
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
  Customer,
  Loan,
} from "@/types/database";
import {
  Search,
  Layers,
  FileDown,
  Lock,
  Check,
  XCircle,
  PlusCircle,
  ArrowLeft,
  AlertTriangle,
  Pencil,
  CheckCircle2,
} from "lucide-react";

interface LoanWithCustomer extends Loan {
  customers?: Customer;
  reconciliation?: LoanReconciliation;
}

function LoansInner() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramCustomerId = searchParams.get("customerId") || "";
  const paramLoanId = searchParams.get("loanId") || "";
  const paramQ = searchParams.get("q") || "";

  const [allLoans, setAllLoans] = useState<LoanWithCustomer[]>([]);
  const [searchText, setSearchText] = useState(paramQ);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "COMPLETED" | "PRECLOSED" | "MISMATCH">("ALL");
  const [showSuggest, setShowSuggest] = useState(false);

  // Selected user & loan term detail state
  const [selectedLoan, setSelectedLoan] = useState<LoanWithCustomer | null>(null);
  const [customerTerms, setCustomerTerms] = useState<Loan[]>([]);
  const [schedules, setSchedules] = useState<CollectionSchedule[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>(getTodayIST().slice(0, 7));
  const [editAmounts, setEditAmounts] = useState<Record<string, string>>({});
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Close loan modal state
  const [showCloseForm, setShowCloseForm] = useState(false);
  const [closureType, setClosureType] = useState<"FULL_COMPLETION" | "PRECLOSURE">("FULL_COMPLETION");
  const [settlementAmt, setSettlementAmt] = useState("0");
  const [adjustmentAmt, setAdjustmentAmt] = useState("0");
  const [adjustmentReason, setAdjustmentReason] = useState("");

  // Edit user name / loan amount / repayable amount modal state
  const [showEditForm, setShowEditForm] = useState(false);
  const [editCustomerName, setEditCustomerName] = useState("");
  const [editPrincipal, setEditPrincipal] = useState("");
  const [editRepayable, setEditRepayable] = useState("");
  const [editDaily, setEditDaily] = useState("");
  const [editDuration, setEditDuration] = useState("");
  const [editReason, setEditReason] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoadingList(true);
    try {
      const loansRes = await fetch("/api/loans");
      if (loansRes.ok) {
        const data = await loansRes.json();
        setAllLoans(data.loans ?? []);
      }
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const loadLoanDetail = useCallback(async (loanIdToLoad: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/loans/${loanIdToLoad}`);
      if (res.ok) {
        const data = await res.json();
        const loanObj: LoanWithCustomer = data.loan;
        setSelectedLoan(loanObj);
        setCustomerTerms(data.customerLoans ?? []);
        const scheds: CollectionSchedule[] = data.schedules ?? [];
        setSchedules(scheds);
        const initEdits: Record<string, string> = {};
        for (const s of scheds) {
          initEdits[s.id] = String(
            Number(s.actual_received_amount) > 0
              ? s.actual_received_amount
              : s.status === "MISSED"
              ? 0
              : s.expected_amount
          );
        }
        setEditAmounts(initEdits);
        setSettlementAmt(String(loanObj?.remaining_contractual_repayment ?? 0));

        // Pre-populate edit form
        const cust = Array.isArray(loanObj.customers) ? loanObj.customers[0] : loanObj.customers;
        setEditCustomerName(cust?.full_name ?? "");
        setEditPrincipal(String(loanObj.principal_amount));
        setEditRepayable(String(loanObj.total_contractual_repayment));
        setEditDaily(String(loanObj.daily_installment));
        setEditDuration(String(loanObj.duration_days));
        setEditReason("");

        const currentYm = getTodayIST().slice(0, 7);
        const loanMonths = Array.from(new Set(scheds.map((s) => s.scheduled_date.slice(0, 7))));
        if (loanMonths.includes(currentYm)) {
          setSelectedMonth(currentYm);
        } else if (loanMonths.length > 0) {
          setSelectedMonth(loanMonths[loanMonths.length - 1]);
        } else {
          setSelectedMonth("ALL");
        }
      }
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (paramLoanId) {
      loadLoanDetail(paramLoanId);
      return;
    }
    if (paramCustomerId && allLoans.length > 0) {
      const matching = allLoans.filter((l) => l.customer_id === paramCustomerId);
      const preferred = matching.find((l) => l.status === "ACTIVE") ?? matching[0];
      if (preferred) {
        loadLoanDetail(preferred.id);
      }
    } else if (!paramLoanId && !paramCustomerId) {
      setSelectedLoan(null);
    }
  }, [paramLoanId, paramCustomerId, allLoans, loadLoanDetail]);

  const nonCancelledLoans = useMemo(
    () => allLoans.filter((l) => l.status !== "CANCELLED"),
    [allLoans]
  );

  const searchMatchedLoans = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return nonCancelledLoans;
    return nonCancelledLoans.filter((l) => {
      const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
      return (
        l.loan_code.toLowerCase().includes(q) ||
        (l.plan_name_snapshot ?? "").toLowerCase().includes(q) ||
        (l.status ?? "").toLowerCase().includes(q) ||
        String(l.principal_amount).includes(q) ||
        String(l.daily_installment).includes(q) ||
        String(l.duration_days).includes(q) ||
        (l.start_date ?? "").includes(q) ||
        (cust?.full_name ?? "").toLowerCase().includes(q) ||
        (cust?.customer_code ?? "").toLowerCase().includes(q) ||
        (cust?.mobile_number ?? "").toLowerCase().includes(q) ||
        (cust?.address ?? "").toLowerCase().includes(q)
      );
    });
  }, [nonCancelledLoans, searchText]);

  const filteredLoans = useMemo(() => {
    return searchMatchedLoans.filter((l) => {
      if (statusFilter === "ALL") return true;
      if (statusFilter === "MISMATCH") return Boolean(l.reconciliation?.isMismatch);
      return l.status === statusFilter;
    });
  }, [searchMatchedLoans, statusFilter]);

  const dropdownSuggestions = useMemo(
    () => (searchText.trim() ? searchMatchedLoans.slice(0, 25) : []),
    [searchMatchedLoans, searchText]
  );

  // Portfolio totals matching Dashboard
  const portfolioStats = useMemo(() => {
    const open = nonCancelledLoans.filter((l) => l.status === "ACTIVE");
    const completed = nonCancelledLoans.filter((l) => l.status === "COMPLETED");
    const preclosed = nonCancelledLoans.filter((l) => l.status === "PRECLOSED");
    const mismatched = nonCancelledLoans.filter((l) => l.reconciliation?.isMismatch);
    return {
      totalCount: nonCancelledLoans.length,
      openCount: open.length,
      completedCount: completed.length,
      preclosedCount: preclosed.length,
      mismatchCount: mismatched.length,
      principalDisbursed: nonCancelledLoans.reduce((a, l) => a + Number(l.principal_amount), 0),
      totalReceivable: nonCancelledLoans.reduce((a, l) => a + Number(l.total_contractual_repayment), 0),
      totalReceived: nonCancelledLoans.reduce((a, l) => a + Number(l.total_actual_received), 0),
      totalPending: open.reduce((a, l) => a + Number(l.remaining_contractual_repayment), 0),
    };
  }, [nonCancelledLoans]);

  const availableMonths = useMemo(() => {
    return Array.from(new Set(schedules.map((s) => s.scheduled_date.slice(0, 7)))).sort();
  }, [schedules]);

  const visibleSchedules = useMemo(() => {
    if (selectedMonth === "ALL") return schedules;
    return schedules.filter((s) => s.scheduled_date.startsWith(selectedMonth));
  }, [schedules, selectedMonth]);

  const handleSelectLoan = (loan: LoanWithCustomer) => {
    setShowSuggest(false);
    setFeedback(null);
    router.push(`/loans?customerId=${loan.customer_id}&loanId=${loan.id}`);
  };

  const handleClearSelection = () => {
    setSelectedLoan(null);
    setSchedules([]);
    setCustomerTerms([]);
    setShowEditForm(false);
    router.push("/loans");
  };

  const handleSaveEntry = async (sched: CollectionSchedule, forcedAmount?: number) => {
    setFeedback(null);
    const amount = forcedAmount !== undefined ? forcedAmount : Number(editAmounts[sched.id] ?? 0);
    const res = await fetch("/api/collections/entry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: sched.loan_id,
        collection_date: sched.scheduled_date,
        amount,
        payment_mode: "CASH",
        is_auto: false,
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
            ? `${formatDateDDMMYYYY(sched.scheduled_date)} साठी अप्राप्त (₹0) नोंदवले.`
            : `Marked Not Received (₹0) for ${formatDateDDMMYYYY(sched.scheduled_date)}.`
          : lang === "mr"
          ? `${formatDateDDMMYYYY(sched.scheduled_date)} साठी ${formatINR(amount)} जतन केले.`
          : `Saved ${formatINR(amount)} for ${formatDateDDMMYYYY(sched.scheduled_date)}.`,
    });
    if (selectedLoan) {
      await Promise.all([loadLoanDetail(selectedLoan.id), loadDirectory()]);
    }
  };

  const handleCloseLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLoan) return;
    setFeedback(null);
    const res = await fetch("/api/loans/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: selectedLoan.id,
        closure_type: closureType,
        closure_date: getTodayIST(),
        settlement_amount: Number(settlementAmt),
        adjustment_amount: Number(adjustmentAmt),
        adjustment_reason: adjustmentReason || null,
        payment_mode: "CASH",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setShowCloseForm(false);
    setFeedback({
      type: "ok",
      text: lang === "mr" ? "कर्ज यशस्वीरीत्या बंद झाले." : "Loan closed successfully.",
    });
    await Promise.all([loadLoanDetail(selectedLoan.id), loadDirectory()]);
  };

  const handleEditLoanSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLoan) return;
    setFeedback(null);
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/loans/${selectedLoan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: editCustomerName.trim(),
          principal_amount: Number(editPrincipal),
          total_contractual_repayment: Number(editRepayable),
          daily_installment: Number(editDaily),
          duration_days: Number.parseInt(editDuration, 10),
          reason: editReason.trim() || "Admin edited user/loan details",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
        return;
      }
      setShowEditForm(false);
      setFeedback({
        type: "ok",
        text: lang === "mr" ? "ग्राहक व कर्ज माहिती अद्ययावत झाली." : "Customer & loan details updated.",
      });
      await Promise.all([loadLoanDetail(selectedLoan.id), loadDirectory()]);
    } finally {
      setSavingEdit(false);
    }
  };

  const isAdmin = profile?.role === "ADMIN";
  const selectedCust = selectedLoan
    ? Array.isArray(selectedLoan.customers)
      ? selectedLoan.customers[0]
      : selectedLoan.customers
    : null;

  return (
    <AppShell>
      <div className="space-y-4">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.loans.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">{t.loans.principalRuleNote}</p>
          </div>
          <Link href="/loans/plans">
            <Button variant="outline" size="sm" className="h-9 gap-1.5">
              <Layers className="h-4 w-4" />
              {t.loans.plansTitle}
            </Button>
          </Link>
        </div>

        {/* Auto-Suggest Customer & Term Search Box */}
        <Card>
          <CardContent className="p-3 sm:p-4">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              {t.loans.searchUserPrompt}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <Input
                value={searchText}
                onFocus={() => setShowSuggest(true)}
                onBlur={() => setTimeout(() => setShowSuggest(false), 180)}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setShowSuggest(true);
                }}
                placeholder={`${t.common.search}: ${t.customers.fullName} / ${t.loans.loanId} / ${t.customers.mobileNumber} / ${t.loans.plan}`}
                className="h-11 pl-9 text-sm"
              />
              {showSuggest && dropdownSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-12 z-40 max-h-72 overflow-y-auto rounded-lg border bg-white shadow-xl divide-y">
                  {dropdownSuggestions.map((l) => {
                    const c = Array.isArray(l.customers) ? l.customers[0] : l.customers;
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onMouseDown={() => handleSelectLoan(l)}
                        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-sky-50"
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900">
                            {c?.full_name ?? "-"}{" "}
                            <span className="font-mono text-xs font-normal text-primary">
                              ({l.loan_code} • Term #{l.term_number ?? 1})
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">
                            {l.plan_name_snapshot} • {formatINR(l.principal_amount)} •{" "}
                            {formatDateDDMMYYYY(l.start_date)} → {formatDateDDMMYYYY(l.expected_end_date)}
                          </p>
                        </div>
                        <StatusBadge status={l.status} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {feedback && (
          <div
            className={`rounded-md border px-4 py-2.5 text-sm ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* If NO user selected yet -> show ALL loans & exact portfolio summary */}
        {!selectedLoan ? (
          <div className="space-y-4">
            {/* Portfolio Summary Strip (matches Dashboard 1:1) */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg border bg-white p-2.5 text-xs">
                <p className="text-slate-500">{t.dashboard.totalLoansCount}</p>
                <p className="text-base font-bold text-slate-900">{portfolioStats.totalCount}</p>
                <p className="text-[10px] text-slate-500">
                  {t.statuses.ACTIVE}: {portfolioStats.openCount} | {t.statuses.COMPLETED}:{" "}
                  {portfolioStats.completedCount + portfolioStats.preclosedCount}
                </p>
              </div>
              <div className="rounded-lg border bg-white p-2.5 text-xs">
                <p className="text-slate-500">{t.dashboard.principalDisbursed}</p>
                <p className="text-base font-bold text-slate-900">
                  {formatINR(portfolioStats.principalDisbursed)}
                </p>
              </div>
              <div className="rounded-lg border bg-white p-2.5 text-xs">
                <p className="text-slate-500">{t.dashboard.contractualRepayment}</p>
                <p className="text-base font-bold text-slate-900">
                  {formatINR(portfolioStats.totalReceivable)}
                </p>
              </div>
              <div className="rounded-lg border border-l-4 border-l-emerald-500 bg-white p-2.5 text-xs">
                <p className="text-slate-500">{t.dashboard.actualReceived}</p>
                <p className="text-base font-bold text-emerald-700">
                  {formatINR(portfolioStats.totalReceived)}
                </p>
              </div>
              <div className="rounded-lg border border-l-4 border-l-amber-500 bg-white p-2.5 text-xs">
                <p className="text-slate-500">{t.dashboard.remainingRepayment}</p>
                <p className="text-base font-bold text-amber-800">
                  {formatINR(portfolioStats.totalPending)}
                </p>
              </div>
              <div
                className={`rounded-lg border border-l-4 p-2.5 text-xs ${
                  portfolioStats.mismatchCount > 0
                    ? "border-rose-300 border-l-rose-600 bg-rose-50"
                    : "border-l-emerald-500 bg-white"
                }`}
              >
                <p className="text-slate-600">{lang === "mr" ? "जुळणी फरक" : "Mismatches"}</p>
                <p
                  className={`text-base font-bold ${
                    portfolioStats.mismatchCount > 0 ? "text-rose-700" : "text-emerald-700"
                  }`}
                >
                  {portfolioStats.mismatchCount}
                </p>
              </div>
            </div>

            {/* Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "ALL", label: `${lang === "mr" ? "सर्व" : "All"} (${portfolioStats.totalCount})` },
                  { key: "ACTIVE", label: `${t.statuses.ACTIVE} (${portfolioStats.openCount})` },
                  { key: "COMPLETED", label: `${t.statuses.COMPLETED} (${portfolioStats.completedCount})` },
                  { key: "PRECLOSED", label: `${t.statuses.PRECLOSED} (${portfolioStats.preclosedCount})` },
                  {
                    key: "MISMATCH",
                    label: `${lang === "mr" ? "जुळणी फरक" : "Mismatch"} (${portfolioStats.mismatchCount})`,
                  },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.key}
                  size="sm"
                  variant={statusFilter === tab.key ? "default" : "outline"}
                  onClick={() => setStatusFilter(tab.key)}
                  className="h-9 text-xs"
                >
                  {tab.label}
                </Button>
              ))}
            </div>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  {lang === "mr"
                    ? `सर्व ग्राहक व कर्जे (${filteredLoans.length}) — तपशील पाहण्यासाठी क्लिक करा`
                    : `All Users & Loans (${filteredLoans.length}) — Tap to View Details`}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {loadingList ? (
                  <p className="text-sm text-slate-500">{t.common.loading}</p>
                ) : filteredLoans.length === 0 ? (
                  <p className="text-sm text-slate-500">{t.common.noData}</p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredLoans.map((l) => {
                      const c = Array.isArray(l.customers) ? l.customers[0] : l.customers;
                      const recon = l.reconciliation;
                      const isShort = recon?.severity === "SHORT";
                      const isAhead = recon?.severity === "AHEAD";
                      return (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => handleSelectLoan(l)}
                          className={`rounded-lg border p-3 text-left transition hover:border-primary hover:bg-sky-50/40 ${
                            isShort
                              ? "border-rose-300 bg-rose-50/50"
                              : isAhead
                              ? "border-amber-300 bg-amber-50/40"
                              : "bg-white"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-slate-900">
                                {c?.full_name ?? "-"}
                              </p>
                              <p className="font-mono text-xs text-primary">
                                {l.loan_code} • Term #{l.term_number ?? 1}
                              </p>
                            </div>
                            <StatusBadge status={l.status} />
                          </div>

                          <div className="mt-2 grid grid-cols-3 gap-1.5 text-[11px] text-slate-600">
                            <div>
                              <span className="text-slate-400">{t.loans.originalPrincipal}</span>
                              <p className="font-semibold text-slate-800">{formatINR(l.principal_amount)}</p>
                            </div>
                            <div>
                              <span className="text-slate-400">{t.loans.totalActualReceived}</span>
                              <p className="font-bold text-emerald-700">{formatINR(l.total_actual_received)}</p>
                            </div>
                            <div>
                              <span className="text-slate-400">{t.loans.remainingContractualRepayment}</span>
                              <p className="font-bold text-amber-800">
                                {formatINR(l.remaining_contractual_repayment)}
                              </p>
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t pt-1.5 text-[11px]">
                            <span className="text-slate-500">
                              {formatDateDDMMYYYY(l.start_date)} → {formatDateDDMMYYYY(l.expected_end_date)}
                            </span>
                            {recon?.isMismatch ? (
                              <span
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold ${
                                  isShort
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                <AlertTriangle className="h-3 w-3" />
                                {recon.daysCompleted}d×{formatINR(l.daily_installment)}=
                                {formatINR(recon.expectedByDaysRupees)} ({recon.differenceRupees >= 0 ? "+" : ""}
                                {formatINR(recon.differenceRupees)})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-emerald-700 font-medium">
                                <CheckCircle2 className="h-3 w-3" />
                                {recon?.daysCompleted ?? 0}d {lang === "mr" ? "जुळले" : "Matched"}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        ) : loadingDetail ? (
          <p className="text-sm text-slate-500">{t.common.loading}</p>
        ) : (
          /* Selected User's Loan & Daily Collection Details */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button size="sm" variant="outline" onClick={handleClearSelection} className="gap-1.5">
                <ArrowLeft className="h-4 w-4" />
                {lang === "mr" ? "सर्व ग्राहक पहा" : "All Users"}
              </Button>
              <div className="flex flex-wrap gap-2">
                <a href={`/api/reports/pdf?type=customer_ledger&loanId=${selectedLoan.id}&lang=${lang}`}>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <FileDown className="h-4 w-4" />
                    {t.common.downloadPdf}
                  </Button>
                </a>
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowEditForm(!showEditForm)}
                    className="gap-1.5"
                  >
                    <Pencil className="h-4 w-4" />
                    {lang === "mr" ? "नाव / कर्ज रक्कम बदला" : "Edit Name / Loan"}
                  </Button>
                )}
                {isAdmin && selectedLoan.status === "ACTIVE" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowCloseForm(!showCloseForm)}
                    className="gap-1.5"
                  >
                    <Lock className="h-4 w-4" />
                    {t.loans.precloseLoan}
                  </Button>
                )}
                {isAdmin && selectedLoan.status !== "ACTIVE" && (
                  <Link href={`/customers/${selectedLoan.customer_id}`}>
                    <Button size="sm" className="gap-1.5">
                      <PlusCircle className="h-4 w-4" />
                      {t.customers.newLoan}
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {/* Loan Term Switcher */}
            {customerTerms.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-3">
                <span className="text-xs font-semibold text-slate-600">{t.loans.selectTerm}:</span>
                {customerTerms.map((term, idx) => (
                  <Button
                    key={term.id}
                    size="sm"
                    variant={term.id === selectedLoan.id ? "default" : "outline"}
                    onClick={() =>
                      router.push(`/loans?customerId=${selectedLoan.customer_id}&loanId=${term.id}`)
                    }
                    className="h-8 text-xs"
                  >
                    {idx === 0 && term.status === "ACTIVE"
                      ? `Current (Term #${term.term_number ?? 1} - ${term.loan_code})`
                      : `Previous (Term #${term.term_number ?? 1} - ${term.loan_code} - ${term.status})`}
                  </Button>
                ))}
              </div>
            )}

            {/* Loan Summary Card + Mismatch / Closure Banner */}
            <Card
              className={`border-2 ${
                selectedLoan.reconciliation?.isMismatch ? "border-rose-400" : "border-slate-200"
              }`}
            >
              <CardHeader className="border-b bg-slate-50 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-lg">
                      {selectedCust?.full_name ?? "-"}{" "}
                      <span className="font-mono text-sm text-primary">
                        ({selectedLoan.loan_code} • Term #{selectedLoan.term_number ?? 1})
                      </span>
                    </CardTitle>
                    <p className="text-xs text-slate-500">
                      {selectedLoan.plan_name_snapshot} • {formatDateDDMMYYYY(selectedLoan.start_date)} →{" "}
                      {formatDateDDMMYYYY(selectedLoan.expected_end_date)}
                      {selectedLoan.closed_date
                        ? ` • ${t.loans.closedDate}: ${formatDateDDMMYYYY(selectedLoan.closed_date)}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={selectedLoan.status} />
                    {selectedLoan.status === "COMPLETED" && (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                        {Number(selectedLoan.remaining_contractual_repayment) === 0
                          ? lang === "mr"
                            ? "पूर्ण वसुली"
                            : "Full Recovery"
                          : lang === "mr"
                          ? "कालावधी पूर्ण"
                          : "Tenure Completed"}
                      </span>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 p-4">
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                  <div>
                    <span className="text-slate-500">{t.loans.originalPrincipal}</span>
                    <p className="text-sm font-bold">{formatINR(selectedLoan.principal_amount)}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.loans.dailyInstallment}</span>
                    <p className="text-sm font-bold">
                      {formatINR(selectedLoan.daily_installment)} × {selectedLoan.duration_days}d
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.loans.totalContractualRepayment}</span>
                    <p className="text-sm font-bold">
                      {formatINR(selectedLoan.total_contractual_repayment)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.loans.totalActualReceived}</span>
                    <p className="text-sm font-bold text-emerald-700">
                      {formatINR(selectedLoan.total_actual_received)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.loans.remainingContractualRepayment}</span>
                    <p className="text-sm font-bold text-amber-800">
                      {formatINR(selectedLoan.remaining_contractual_repayment)}
                    </p>
                  </div>
                </div>

                {selectedLoan.reconciliation?.isMismatch && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>
                      <strong>{lang === "mr" ? "जुळणी विसंगती:" : "Mismatch Highlight:"}</strong>{" "}
                      {selectedLoan.reconciliation.daysCompleted} {lang === "mr" ? "दिवस" : "days"} ×{" "}
                      {formatINR(selectedLoan.daily_installment)} ={" "}
                      <strong>{formatINR(selectedLoan.reconciliation.expectedByDaysRupees)}</strong>,{" "}
                      {lang === "mr" ? "प्रत्यक्ष जमा" : "Actual Paid"} ={" "}
                      <strong>{formatINR(selectedLoan.total_actual_received)}</strong> (
                      {selectedLoan.reconciliation.differenceRupees >= 0 ? "+" : ""}
                      {formatINR(selectedLoan.reconciliation.differenceRupees)})
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Admin Edit Name / Loan Amount / Repayable Amount Form */}
            {isAdmin && showEditForm && (
              <Card className="border-sky-300 bg-sky-50/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">
                    {lang === "mr"
                      ? "ग्राहक नाव, मुद्दल, परतफेड व दैनिक हप्ता सुधारा"
                      : "Edit Customer Name, Loan Amount & Repayable Amount"}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleEditLoanSave} className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.customers.fullName} *</label>
                      <Input
                        required
                        value={editCustomerName}
                        onChange={(e) => setEditCustomerName(e.target.value)}
                        className="h-10 bg-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">
                        {t.loans.originalPrincipal} (₹) *
                      </label>
                      <Input
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        value={editPrincipal}
                        onChange={(e) => setEditPrincipal(e.target.value)}
                        className="h-10 bg-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">
                        {t.loans.totalContractualRepayment} (₹) *
                      </label>
                      <Input
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        value={editRepayable}
                        onChange={(e) => setEditRepayable(e.target.value)}
                        className="h-10 bg-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">
                        {t.loans.dailyInstallment} (₹) *
                      </label>
                      <Input
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        value={editDaily}
                        onChange={(e) => setEditDaily(e.target.value)}
                        className="h-10 bg-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.durationDays} *</label>
                      <Input
                        type="number"
                        min="1"
                        max="3650"
                        required
                        value={editDuration}
                        onChange={(e) => setEditDuration(e.target.value)}
                        className="h-10 bg-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.common.reason}</label>
                      <Input
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        placeholder={lang === "mr" ? "बदलाचे कारण" : "Reason for edit"}
                        className="h-10 bg-white"
                      />
                    </div>
                    <div className="sm:col-span-3 flex gap-2">
                      <Button type="submit" disabled={savingEdit}>
                        {savingEdit ? t.common.loading : t.common.save}
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setShowEditForm(false)}>
                        {t.common.cancel}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            )}

            {/* Admin Close / Preclose Panel */}
            {isAdmin && showCloseForm && selectedLoan.status === "ACTIVE" && (
              <Card className="border-amber-300">
                <CardHeader>
                  <CardTitle className="text-base">{t.loans.precloseLoan}</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleCloseLoan} className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium">Type</label>
                      <Select
                        value={closureType}
                        onChange={(e) =>
                          setClosureType(e.target.value as "FULL_COMPLETION" | "PRECLOSURE")
                        }
                      >
                        <option value="FULL_COMPLETION">FULL_COMPLETION</option>
                        <option value="PRECLOSURE">PRECLOSURE</option>
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.settlementAmount}</label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={settlementAmt}
                        onChange={(e) => setSettlementAmt(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.adjustmentAmount}</label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={adjustmentAmt}
                        onChange={(e) => setAdjustmentAmt(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.adjustmentReason}</label>
                      <Input
                        value={adjustmentReason}
                        onChange={(e) => setAdjustmentReason(e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-4 flex gap-2">
                      <Button type="submit">{t.common.confirm}</Button>
                      <Button type="button" variant="outline" onClick={() => setShowCloseForm(false)}>
                        {t.common.cancel}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            )}

            {/* Month Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700">{t.loans.selectMonth}:</span>
                <Select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-9 w-48 text-xs"
                >
                  {availableMonths.map((ym) => (
                    <option key={ym} value={ym}>
                      {ym}
                    </option>
                  ))}
                  <option value="ALL">{t.loans.allMonths}</option>
                </Select>
              </div>
              <span className="text-xs text-slate-500">
                {visibleSchedules.length} {lang === "mr" ? "दिवस" : "days"}
              </span>
            </div>

            {/* Daily Collection Schedule Rows */}
            <Card>
              <CardContent className="overflow-x-auto p-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">{t.loans.collectionDay}</th>
                      <th className="px-3 py-2.5">{t.common.date}</th>
                      <th className="px-3 py-2.5">{t.loans.expectedDaily}</th>
                      <th className="px-3 py-2.5">{t.loans.actualReceived}</th>
                      <th className="px-3 py-2.5">{t.loans.remainingBalance}</th>
                      <th className="px-3 py-2.5">{t.common.status}</th>
                      {isAdmin && <th className="px-3 py-2.5">{t.common.actions}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {visibleSchedules.length === 0 ? (
                      <tr>
                        <td colSpan={isAdmin ? 7 : 6} className="px-4 py-6 text-center text-slate-500">
                          {t.common.noData}
                        </td>
                      </tr>
                    ) : (
                      visibleSchedules.map((s) => (
                        <tr
                          key={s.id}
                          className={s.status === "MISSED" ? "bg-rose-50/60" : "hover:bg-slate-50"}
                        >
                          <td className="px-3 py-2.5 font-mono font-semibold">#{s.day_number}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {formatDateDDMMYYYY(s.scheduled_date)}
                          </td>
                          <td className="px-3 py-2.5">{formatINR(s.expected_amount)}</td>
                          <td className="px-3 py-2.5 font-bold text-emerald-700">
                            {formatINR(s.actual_received_amount)}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-amber-800">
                            {formatINR(s.running_contractual_balance)}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusBadge status={s.status} />
                          </td>
                          {isAdmin && (
                            <td className="px-3 py-2">
                              {s.status !== "CANCELLED" && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={editAmounts[s.id] ?? ""}
                                    onChange={(e) =>
                                      setEditAmounts({ ...editAmounts, [s.id]: e.target.value })
                                    }
                                    className="h-8 w-20 text-xs"
                                  />
                                  <Button
                                    size="sm"
                                    variant="success"
                                    className="h-8 px-2 text-xs gap-1"
                                    onClick={() => handleSaveEntry(s)}
                                  >
                                    <Check className="h-3 w-3" />
                                    {t.common.save}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    className="h-8 px-2 text-xs gap-1"
                                    onClick={() => handleSaveEntry(s, 0)}
                                  >
                                    <XCircle className="h-3 w-3" />
                                    0
                                  </Button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function LoansPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm">Loading...</div>}>
      <LoansInner />
    </Suspense>
  );
}

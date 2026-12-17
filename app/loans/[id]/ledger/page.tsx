"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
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
  LoanPlan,
  PaymentTransaction,
} from "@/types/database";
import {
  Printer,
  FileDown,
  FileSpreadsheet,
  IndianRupee,
  RotateCcw,
  Lock,
  RefreshCw,
  ShieldAlert,
  Pencil,
  AlertTriangle,
} from "lucide-react";

interface LoanClosureRow {
  id: string;
  closure_code: string;
  closure_type: string;
  closure_date: string;
  settlement_amount_received: number;
  adjustment_amount: number;
  remarks: string | null;
}

export default function LoanLedgerPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { lang, t } = useLanguage();
  const { profile } = useAuth();

  const [loan, setLoan] = useState<(Loan & { customers?: Customer; reconciliation?: LoanReconciliation }) | null>(null);
  const [schedules, setSchedules] = useState<CollectionSchedule[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [closures, setClosures] = useState<LoanClosureRow[]>([]);
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err" | "warn"; text: string } | null>(null);

  const [showEditDetails, setShowEditDetails] = useState(false);
  const [editCustName, setEditCustName] = useState("");
  const [editPrincipal, setEditPrincipal] = useState("");
  const [editRepayable, setEditRepayable] = useState("");
  const [editDaily, setEditDaily] = useState("");
  const [editDuration, setEditDuration] = useState("");
  const [editReason, setEditReason] = useState("");

  const [payDate, setPayDate] = useState(getTodayIST());
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState<"CASH" | "UPI" | "BANK_TRANSFER" | "OTHER">("CASH");
  const [payNotes, setPayNotes] = useState("");
  const [isAdditional, setIsAdditional] = useState(false);
  const [additionalReason, setAdditionalReason] = useState("");

  const [showPreclose, setShowPreclose] = useState(false);
  const [closureType, setClosureType] = useState<"PRECLOSURE" | "FULL_COMPLETION">("PRECLOSURE");
  const [closureDate, setClosureDate] = useState(getTodayIST());
  const [settlementAmt, setSettlementAmt] = useState("0");
  const [adjustmentAmt, setAdjustmentAmt] = useState("0");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [closureRef, setClosureRef] = useState("");
  const [closureRemarks, setClosureRemarks] = useState("");

  const [showRenew, setShowRenew] = useState(false);
  const [renewPlanId, setRenewPlanId] = useState("");
  const [renewDate, setRenewDate] = useState(getTodayIST());
  const [renewNotes, setRenewNotes] = useState("");

  const [reverseReason, setReverseReason] = useState("");

  const [showOverride, setShowOverride] = useState(false);
  const [overrideSchedId, setOverrideSchedId] = useState("");
  const [overrideField, setOverrideField] = useState<"scheduled_date" | "expected_amount" | "notes">("expected_amount");
  const [overrideValue, setOverrideValue] = useState("");
  const [overrideReason, setOverrideReason] = useState("");

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const [loanRes, plansRes] = await Promise.all([
        fetch(`/api/loans/${id}`),
        fetch("/api/loan-plans"),
      ]);
      if (loanRes.ok) {
        const data = await loanRes.json();
        setLoan(data.loan);
        setSchedules(data.schedules ?? []);
        setTransactions(data.transactions ?? []);
        setClosures(data.closures ?? []);
        if (data.loan) {
          setPayAmount(String(data.loan.daily_installment));
          setSettlementAmt(String(data.loan.remaining_contractual_repayment));
          if (data.schedules?.[0]) setOverrideSchedId(data.schedules[0].id);
          const cust = Array.isArray(data.loan.customers)
            ? data.loan.customers[0]
            : data.loan.customers;
          setEditCustName(cust?.full_name ?? "");
          setEditPrincipal(String(data.loan.principal_amount));
          setEditRepayable(String(data.loan.total_contractual_repayment));
          setEditDaily(String(data.loan.daily_installment));
          setEditDuration(String(data.loan.duration_days));
        }
      }
      if (plansRes.ok) {
        const p = await plansRes.json();
        const activePlans = (p.plans ?? []).filter((pl: LoanPlan) => pl.is_active);
        setPlans(activePlans);
        if (activePlans[0]) setRenewPlanId(activePlans[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: id,
        payment_date: payDate,
        amount: Number(payAmount),
        payment_mode: payMode,
        payment_channel: "WEB",
        is_additional_payment: isAdditional,
        additional_payment_reason: isAdditional ? additionalReason : null,
        notes: payNotes || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({
        type: res.status === 409 ? "warn" : "err",
        text: lang === "mr" ? data.message_mr || data.message : data.message,
      });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        lang === "mr"
          ? `पेमेंट यशस्वीरीत्या नोंदवले (${data.transaction.txn_code}).`
          : `Payment recorded (${data.transaction.txn_code}).`,
    });
    setIsAdditional(false);
    setAdditionalReason("");
    setPayNotes("");
    loadLedger();
  };

  const handleReverse = async (txnId: string) => {
    const reason = reverseReason.trim() || window.prompt(lang === "mr" ? "रद्द करण्याचे कारण लिहा:" : "Enter reversal reason:");
    if (!reason) return;
    setFeedback(null);
    const res = await fetch("/api/payments/reverse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transaction_id: txnId, reason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setReverseReason("");
    setFeedback({
      type: "ok",
      text: lang === "mr" ? `व्यवहार रद्द केला (${data.reversal.reversal_code}).` : `Transaction reversed (${data.reversal.reversal_code}).`,
    });
    loadLedger();
  };

  const handleCloseLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/loans/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loan_id: id,
        closure_type: closureType,
        closure_date: closureDate,
        settlement_amount: Number(settlementAmt),
        adjustment_amount: Number(adjustmentAmt),
        adjustment_reason: adjustmentReason || null,
        payment_mode: payMode,
        payment_reference: closureRef || null,
        remarks: closureRemarks || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text: lang === "mr" ? `कर्ज खाते बंद झाले (${data.closure.closure_code}).` : `Loan closed (${data.closure.closure_code}).`,
    });
    setShowPreclose(false);
    loadLedger();
  };

  const handleRenewLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loan) return;
    setFeedback(null);
    const res = await fetch("/api/loans/renew", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        old_loan_id: id,
        new_plan_id: renewPlanId,
        renewal_date: renewDate,
        settlement_amount: loan.status === "ACTIVE" ? Number(settlementAmt) : 0,
        adjustment_amount: loan.status === "ACTIVE" ? Number(adjustmentAmt) : 0,
        adjustment_reason: adjustmentReason || null,
        notes: renewNotes || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    router.push(`/loans/${data.renewal.new_loan_id}/ledger`);
  };

  const handleAdminOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch(`/api/loans/${id}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity_type: "COLLECTION_SCHEDULE",
        entity_id: overrideSchedId,
        field_name: overrideField,
        new_value: overrideField === "expected_amount" ? Number(overrideValue) : overrideValue,
        reason: overrideReason,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text: lang === "mr" ? "प्रशासक दुरुस्ती ऑडिट नोंदीसह जतन झाली." : "Admin override saved with audit log.",
    });
    setShowOverride(false);
    setOverrideReason("");
    loadLedger();
  };

  const handleSaveEditDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch(`/api/loans/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: editCustName.trim(),
        principal_amount: Number(editPrincipal),
        total_contractual_repayment: Number(editRepayable),
        daily_installment: Number(editDaily),
        duration_days: Number.parseInt(editDuration, 10),
        reason: editReason.trim() || "Admin edited details",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setShowEditDetails(false);
    setEditReason("");
    setFeedback({
      type: "ok",
      text: lang === "mr" ? "नाव, मुद्दल व परतफेड रक्कम जतन झाली." : "Details updated successfully.",
    });
    loadLedger();
  };

  if (loading || !loan) {
    return (
      <AppShell>
        <p className="text-sm text-slate-500">{t.common.loading}</p>
      </AppShell>
    );
  }

  const customer = loan.customers;
  const isAdmin = profile?.role === "ADMIN";
  let cumulative = 0;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {t.loans.ledgerTitle}: {loan.loan_code}
            </h1>
            <p className="text-xs text-slate-500">{t.loans.principalRuleNote}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => window.print()} className="gap-1.5">
              <Printer className="h-4 w-4" />
              {t.common.print}
            </Button>
            <a href={`/api/reports/pdf?type=customer_ledger&loanId=${loan.id}&lang=${lang}`}>
              <Button size="sm" variant="outline" className="gap-1.5">
                <FileDown className="h-4 w-4" />
                {t.common.downloadPdf}
              </Button>
            </a>
            <a href={`/api/reports/csv?type=customer_ledger&loanId=${loan.id}`}>
              <Button size="sm" variant="outline" className="gap-1.5">
                <FileSpreadsheet className="h-4 w-4" />
                {t.common.exportCsv}
              </Button>
            </a>
            {isAdmin && loan.status === "ACTIVE" && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowPreclose(!showPreclose)}
                className="gap-1.5"
              >
                <Lock className="h-4 w-4" />
                {t.loans.precloseLoan}
              </Button>
            )}
            {isAdmin && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowEditDetails(!showEditDetails)}
                  className="gap-1.5"
                >
                  <Pencil className="h-4 w-4" />
                  {lang === "mr" ? "नाव / रक्कम बदला" : "Edit Name / Loan"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowRenew(!showRenew)}
                  className="gap-1.5"
                >
                  <RefreshCw className="h-4 w-4" />
                  {t.loans.renewLoan}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowOverride(!showOverride)}
                  className="gap-1.5"
                >
                  <ShieldAlert className="h-4 w-4" />
                  {t.loans.adminOverride}
                </Button>
              </>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`no-print rounded-md border px-4 py-3 text-sm ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : feedback.type === "warn"
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {feedback.text}
          </div>
        )}

        <Card className="border-2 border-slate-300">
          <CardHeader className="border-b bg-slate-50 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-lg">{t.loans.notebookHeader}</CardTitle>
                <p className="text-xs text-slate-600">{loan.plan_name_snapshot}</p>
              </div>
              <StatusBadge status={loan.status} />
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 pt-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-slate-500">{t.customers.fullName}</p>
              <Link href={`/customers/${loan.customer_id}`} className="text-sm font-bold text-primary hover:underline">
                {customer?.full_name ?? "-"}
              </Link>
              <p className="font-mono text-slate-600">
                {customer?.customer_code} {customer?.mobile_number ? `| ${customer.mobile_number}` : ""}
              </p>
            </div>
            <div>
              <p className="text-slate-500">{t.loans.loanId} / {t.loans.startDate}</p>
              <p className="font-mono text-sm font-bold">{loan.loan_code} (T{loan.term_number ?? 1})</p>
              <p className="text-slate-600">
                {formatDateDDMMYYYY(loan.start_date)} → {formatDateDDMMYYYY(loan.expected_end_date)}
              </p>
            </div>
            <div>
              <p className="text-slate-500">{t.loans.originalPrincipal}</p>
              <p className="text-sm font-bold text-slate-900">{formatINR(loan.principal_amount)}</p>
              <p className="text-slate-600">
                {formatINR(loan.daily_installment)} × {loan.duration_days} {lang === "mr" ? "दिवस" : "days"}
              </p>
            </div>
            <div>
              <p className="text-slate-500">{t.loans.totalContractualRepayment}</p>
              <p className="text-sm font-bold">{formatINR(loan.total_contractual_repayment)}</p>
              <p className="text-emerald-700 font-semibold">
                {t.loans.totalActualReceived}: {formatINR(loan.total_actual_received)}
              </p>
              <p className="text-amber-800 font-bold">
                {t.loans.remainingContractualRepayment}: {formatINR(loan.remaining_contractual_repayment)}
              </p>
            </div>
          </CardContent>
          {loan.reconciliation?.isMismatch && (
            <div className="mx-4 mb-4 flex items-center gap-2 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>
                <strong>{lang === "mr" ? "जुळणी विसंगती:" : "Mismatch:"}</strong>{" "}
                {loan.reconciliation.daysCompleted}d × {formatINR(loan.daily_installment)} ={" "}
                {formatINR(loan.reconciliation.expectedByDaysRupees)} vs{" "}
                {formatINR(loan.total_actual_received)} ({loan.reconciliation.differenceRupees >= 0 ? "+" : ""}
                {formatINR(loan.reconciliation.differenceRupees)})
              </span>
            </div>
          )}
        </Card>

        {isAdmin && showEditDetails && (
          <Card className="no-print border-sky-300 bg-sky-50/30">
            <CardHeader>
              <CardTitle className="text-base">
                {lang === "mr" ? "नाव, मुद्दल, परतफेड व दैनिक हप्ता सुधारा" : "Edit Name, Principal & Repayable Amount"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveEditDetails} className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.customers.fullName} *</label>
                  <Input required value={editCustName} onChange={(e) => setEditCustName(e.target.value)} className="bg-white" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.originalPrincipal} *</label>
                  <Input type="number" min="1" step="0.01" required value={editPrincipal} onChange={(e) => setEditPrincipal(e.target.value)} className="bg-white" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.totalContractualRepayment} *</label>
                  <Input type="number" min="1" step="0.01" required value={editRepayable} onChange={(e) => setEditRepayable(e.target.value)} className="bg-white" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.dailyInstallment} *</label>
                  <Input type="number" min="1" step="0.01" required value={editDaily} onChange={(e) => setEditDaily(e.target.value)} className="bg-white" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.durationDays} *</label>
                  <Input type="number" min="1" max="3650" required value={editDuration} onChange={(e) => setEditDuration(e.target.value)} className="bg-white" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.reason}</label>
                  <Input value={editReason} onChange={(e) => setEditReason(e.target.value)} className="bg-white" />
                </div>
                <div className="sm:col-span-3 flex gap-2">
                  <Button type="submit">{t.common.save}</Button>
                  <Button type="button" variant="outline" onClick={() => setShowEditDetails(false)}>{t.common.cancel}</Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {isAdmin && loan.status === "ACTIVE" && (
          <Card className="no-print">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <IndianRupee className="h-4 w-4 text-emerald-600" />
                {t.loans.recordPayment}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRecordPayment} className="grid gap-3 md:grid-cols-5">
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.date}</label>
                  <Input type="date" required value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.amount}</label>
                  <Input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.paymentMode}</label>
                  <Select value={payMode} onChange={(e) => setPayMode(e.target.value as typeof payMode)}>
                    <option value="CASH">CASH</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK_TRANSFER">BANK TRANSFER</option>
                    <option value="OTHER">OTHER</option>
                  </Select>
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium">{t.common.notes}</label>
                  <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                </div>

                <div className="md:col-span-5 flex flex-wrap items-center gap-4 rounded-md bg-slate-50 p-3 text-xs">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={isAdditional}
                      onChange={(e) => setIsAdditional(e.target.checked)}
                    />
                    {t.loans.additionalSameDay}
                  </label>
                  {isAdditional && (
                    <Input
                      required
                      value={additionalReason}
                      onChange={(e) => setAdditionalReason(e.target.value)}
                      placeholder={t.loans.additionalReason}
                      className="max-w-md"
                    />
                  )}
                </div>

                <div className="md:col-span-5">
                  <Button type="submit" variant="success">
                    {t.loans.recordPayment}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {isAdmin && showPreclose && loan.status === "ACTIVE" && (
          <Card className="no-print border-amber-300">
            <CardHeader>
              <CardTitle>{t.loans.precloseLoan}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCloseLoan} className="grid gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Closure Type</label>
                  <Select
                    value={closureType}
                    onChange={(e) => setClosureType(e.target.value as "PRECLOSURE" | "FULL_COMPLETION")}
                  >
                    <option value="PRECLOSURE">PRECLOSURE</option>
                    <option value="FULL_COMPLETION">FULL_COMPLETION</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.date}</label>
                  <Input type="date" required value={closureDate} onChange={(e) => setClosureDate(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.settlementAmount}</label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    required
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
                  <Input value={adjustmentReason} onChange={(e) => setAdjustmentReason(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.paymentReference}</label>
                  <Input value={closureRef} onChange={(e) => setClosureRef(e.target.value)} />
                </div>
                <div className="md:col-span-3">
                  <label className="mb-1 block text-xs font-medium">{t.loans.remarks}</label>
                  <Input value={closureRemarks} onChange={(e) => setClosureRemarks(e.target.value)} />
                </div>
                <div className="md:col-span-3 flex items-center justify-between text-xs">
                  <span>
                    {t.loans.remainingContractualRepayment}:{" "}
                    <strong>{formatINR(loan.remaining_contractual_repayment)}</strong>
                  </span>
                  <Button type="submit">{t.common.confirm}</Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {isAdmin && showRenew && (
          <Card className="no-print border-primary/40">
            <CardHeader>
              <CardTitle>{t.loans.renewLoan}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRenewLoan} className="grid gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.plan}</label>
                  <Select value={renewPlanId} onChange={(e) => setRenewPlanId(e.target.value)} required>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {lang === "mr" ? p.name_mr : p.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.startDate}</label>
                  <Input type="date" required value={renewDate} onChange={(e) => setRenewDate(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.notes}</label>
                  <Input value={renewNotes} onChange={(e) => setRenewNotes(e.target.value)} />
                </div>
                <div className="md:col-span-3">
                  <Button type="submit">{t.loans.renewLoan}</Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {isAdmin && showOverride && (
          <Card className="no-print border-rose-300">
            <CardHeader>
              <CardTitle>{t.loans.adminOverride}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAdminOverride} className="grid gap-3 md:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.collectionDay}</label>
                  <Select value={overrideSchedId} onChange={(e) => setOverrideSchedId(e.target.value)}>
                    {schedules.map((s) => (
                      <option key={s.id} value={s.id}>
                        Day {s.day_number} ({formatDateDDMMYYYY(s.scheduled_date)})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.audit.field}</label>
                  <Select
                    value={overrideField}
                    onChange={(e) =>
                      setOverrideField(e.target.value as "scheduled_date" | "expected_amount" | "notes")
                    }
                  >
                    <option value="expected_amount">Expected Amount</option>
                    <option value="scheduled_date">Scheduled Date (YYYY-MM-DD)</option>
                    <option value="notes">Notes</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.audit.newValue}</label>
                  <Input required value={overrideValue} onChange={(e) => setOverrideValue(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.reason} *</label>
                  <Input required value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                </div>
                <div className="md:col-span-4">
                  <Button type="submit" variant="destructive">
                    {t.common.save}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="notebook-ledger-table w-full border-collapse text-left text-xs">
              <thead className="border-b-2 border-slate-300 bg-slate-100 font-semibold text-slate-700">
                <tr>
                  <th className="border-r px-2.5 py-2.5">{t.loans.serialNo}</th>
                  <th className="border-r px-2.5 py-2.5">{t.customers.fullName}</th>
                  <th className="border-r px-2.5 py-2.5">{t.common.date}</th>
                  <th className="border-r px-2.5 py-2.5">{t.loans.principalEntry}</th>
                  <th className="border-r px-2.5 py-2.5">{t.loans.expectedDaily}</th>
                  <th className="border-r px-2.5 py-2.5">{t.loans.actualReceived}</th>
                  <th className="border-r px-2.5 py-2.5">{t.loans.collectionDay}</th>
                  <th className="border-r px-2.5 py-2.5">{t.loans.cumulativeReceived}</th>
                  <th className="border-r px-2.5 py-2.5">{t.loans.remainingBalance}</th>
                  <th className="border-r px-2.5 py-2.5">{t.common.status}</th>
                  <th className="px-2.5 py-2.5">{t.loans.remarks}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {schedules.map((s, idx) => {
                  cumulative += Number(s.actual_received_amount);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="border-r px-2.5 py-2 font-mono">{idx + 1}</td>
                      <td className="border-r px-2.5 py-2">{customer?.full_name ?? "-"}</td>
                      <td className="border-r px-2.5 py-2 font-mono">{formatDateDDMMYYYY(s.scheduled_date)}</td>
                      <td className="border-r px-2.5 py-2 font-medium">
                        {idx === 0 ? formatINR(loan.principal_amount) : "-"}
                      </td>
                      <td className="border-r px-2.5 py-2">{formatINR(s.expected_amount)}</td>
                      <td className="border-r px-2.5 py-2 font-semibold text-emerald-700">
                        {formatINR(s.actual_received_amount)}
                      </td>
                      <td className="border-r px-2.5 py-2 text-center">{s.day_number}</td>
                      <td className="border-r px-2.5 py-2 font-medium">{formatINR(cumulative)}</td>
                      <td className="border-r px-2.5 py-2 font-semibold text-amber-800">
                        {formatINR(s.running_contractual_balance)}
                      </td>
                      <td className="border-r px-2.5 py-2">
                        <StatusBadge status={s.status} />
                      </td>
                      <td className="px-2.5 py-2 text-slate-600">
                        {s.notes || (s.is_overridden ? "Overridden" : "-")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="no-print">
          <CardHeader>
            <CardTitle>
              {lang === "mr" ? "नोंदवलेले आर्थिक व्यवहार (Transactions)" : "Committed Payment Transactions"}
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Txn ID</th>
                  <th className="px-4 py-2.5">{t.common.date}</th>
                  <th className="px-4 py-2.5">{t.common.amount}</th>
                  <th className="px-4 py-2.5">{t.loans.paymentMode}</th>
                  <th className="px-4 py-2.5">Channel</th>
                  <th className="px-4 py-2.5">{t.common.status}</th>
                  <th className="px-4 py-2.5">{t.common.notes}</th>
                  {isAdmin && <th className="px-4 py-2.5">{t.common.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 8 : 7} className="px-4 py-4 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  transactions.map((txn) => (
                    <tr key={txn.id}>
                      <td className="px-4 py-2.5 font-mono font-semibold">{txn.txn_code}</td>
                      <td className="px-4 py-2.5">{formatDateDDMMYYYY(txn.payment_date)}</td>
                      <td className="px-4 py-2.5 font-bold">{formatINR(txn.amount)}</td>
                      <td className="px-4 py-2.5">{txn.payment_mode}</td>
                      <td className="px-4 py-2.5">{txn.payment_channel}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={txn.status} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {txn.additional_payment_reason || txn.notes || "-"}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-2.5">
                          {txn.status === "COMMITTED" && (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => handleReverse(txn.id)}
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {t.loans.reversePayment}
                            </Button>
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

        {closures.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>{lang === "mr" ? "कर्ज समाप्ती नोंदी" : "Closure History"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {closures.map((c) => (
                <div key={c.id} className="rounded-md bg-slate-50 p-3">
                  <strong>{c.closure_code}</strong> • {c.closure_type} • {formatDateDDMMYYYY(c.closure_date)} •{" "}
                  {t.loans.settlementAmount}: {formatINR(c.settlement_amount_received)} •{" "}
                  {t.loans.adjustmentAmount}: {formatINR(c.adjustment_amount)} • {c.remarks || "-"}
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}

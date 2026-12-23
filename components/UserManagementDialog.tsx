"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { useLanguage } from "@/lib/i18n/context";
import { addDaysISO, formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import {
  computeNewLoanImpact,
  computePrecloseImpact,
  computeUserEditImpact,
  getCollectionStartFromDisbursedDate,
  getLoanDisbursedDate,
  type PortfolioDelta,
  type PortfolioTotals,
} from "@/lib/calculations/user-edit-preview";
import type { Customer, Loan, LoanPlan } from "@/types/database";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Pencil,
  PlusCircle,
  Trash2,
  X,
} from "lucide-react";

export type UserDialogTab = "edit" | "preclose" | "new_loan" | "delete";

interface UserManagementDialogProps {
  customerId: string;
  initialLoanId?: string | null;
  initialTab?: UserDialogTab;
  onClose: () => void;
  onSuccess: (message?: string, createdLoanId?: string) => void;
}

const EMPTY_TOTALS: PortfolioTotals = {
  totalDisbursed: 0,
  totalReceivable: 0,
  totalCollected: 0,
  totalPending: 0,
  dailyTarget: 0,
  activeLoansCount: 0,
};

function DeltaBadge({ value, isMoney = true }: { value: number; isMoney?: boolean }) {
  if (value === 0) return <span className="text-slate-400">—</span>;
  const sign = value > 0 ? "+" : "";
  const formatted = isMoney ? `${sign}${formatINR(value)}` : `${sign}${value}`;
  return (
    <span className={`font-semibold ${value > 0 ? "text-emerald-700" : "text-rose-700"}`}>
      {formatted}
    </span>
  );
}

function PortfolioImpactTable({
  delta,
  lang,
}: {
  delta: PortfolioDelta;
  lang: "mr" | "en";
}) {
  const rows = [
    {
      label: lang === "mr" ? "एकूण वितरित मुद्दल" : "Total Disbursed",
      before: delta.before.totalDisbursed,
      after: delta.after.totalDisbursed,
      diff: delta.diff.totalDisbursed,
    },
    {
      label: lang === "mr" ? "एकूण येणे रक्कम" : "Total Receivable",
      before: delta.before.totalReceivable,
      after: delta.after.totalReceivable,
      diff: delta.diff.totalReceivable,
    },
    {
      label: lang === "mr" ? "एकूण जमा / वसुली" : "Total Collected",
      before: delta.before.totalCollected,
      after: delta.after.totalCollected,
      diff: delta.diff.totalCollected,
    },
    {
      label: lang === "mr" ? "एकूण बाकी रक्कम" : "Total Pending",
      before: delta.before.totalPending,
      after: delta.after.totalPending,
      diff: delta.diff.totalPending,
    },
    {
      label: lang === "mr" ? "दैनिक अपेक्षित वसुली" : "Daily Target",
      before: delta.before.dailyTarget,
      after: delta.after.dailyTarget,
      diff: delta.diff.dailyTarget,
    },
  ];

  return (
    <div className="overflow-x-auto rounded-md border bg-white">
      <table className="w-full text-left text-xs">
        <thead className="border-b bg-slate-50 font-semibold text-slate-600">
          <tr>
            <th className="px-3 py-2">{lang === "mr" ? "एकूण गणना" : "Overall Total"}</th>
            <th className="px-3 py-2">{lang === "mr" ? "पूर्वी" : "Before"}</th>
            <th className="px-3 py-2">{lang === "mr" ? "बदलानंतर" : "After"}</th>
            <th className="px-3 py-2">{lang === "mr" ? "फरक" : "Change"}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.label}>
              <td className="px-3 py-2 font-medium text-slate-700">{r.label}</td>
              <td className="px-3 py-2 text-slate-600">{formatINR(r.before)}</td>
              <td className="px-3 py-2 font-bold text-slate-900">{formatINR(r.after)}</td>
              <td className="px-3 py-2">
                <DeltaBadge value={r.diff} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UserManagementDialog({
  customerId,
  initialLoanId,
  initialTab = "edit",
  onClose,
  onSuccess,
}: UserManagementDialogProps) {
  const { lang, t } = useLanguage();
  const todayIST = getTodayIST();

  const [tab, setTab] = useState<UserDialogTab>(initialTab);
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [postCloseBanner, setPostCloseBanner] = useState<string | null>(null);

  // Loaded data
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [canDelete, setCanDelete] = useState(false);
  const [portfolioTotals, setPortfolioTotals] = useState<PortfolioTotals>(EMPTY_TOTALS);
  const [supersededLoanIds, setSupersededLoanIds] = useState<string[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(initialLoanId ?? null);
  const [committedPayments, setCommittedPayments] = useState<
    Array<{ payment_date: string; amount: number }>
  >([]);

  // Edit customer + loan form state
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [address, setAddress] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [custNotes, setCustNotes] = useState("");
  const [custStatus, setCustStatus] = useState<"ACTIVE" | "ARCHIVED">("ACTIVE");
  const [editStartDate, setEditStartDate] = useState("");
  const [editPrincipal, setEditPrincipal] = useState("");
  const [editDaily, setEditDaily] = useState("");
  const [editDuration, setEditDuration] = useState("");
  const [editTotalRepayable, setEditTotalRepayable] = useState("");
  const [editLoanNotes, setEditLoanNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [markPaidFromStart, setMarkPaidFromStart] = useState(true);
  const [syncPastDaily, setSyncPastDaily] = useState(false);

  // Preclose form state
  const [fullAmountReceived, setFullAmountReceived] = useState(true);
  const [closureDate, setClosureDate] = useState(todayIST);
  const [settlementAmt, setSettlementAmt] = useState("0");
  const [adjustmentAmt, setAdjustmentAmt] = useState("0");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [paymentMode, setPaymentMode] = useState<"CASH" | "UPI" | "BANK_TRANSFER" | "OTHER">("CASH");
  const [paymentRef, setPaymentRef] = useState("");
  const [closureRemarks, setClosureRemarks] = useState("");

  // New Loan (Term #N) form state
  const defaultDisbursed = todayIST;
  const defaultCollectionStart = addDaysISO(todayIST, 1);
  const [newPlanId, setNewPlanId] = useState("");
  const [newDisbursedDate, setNewDisbursedDate] = useState(defaultDisbursed);
  const [newCollectionStartDate, setNewCollectionStartDate] = useState(defaultCollectionStart);
  const [newPrincipal, setNewPrincipal] = useState("");
  const [newDaily, setNewDaily] = useState("");
  const [newDuration, setNewDuration] = useState("45");
  const [newTotalRepayable, setNewTotalRepayable] = useState("");
  const [newMarkPaidFromStart, setNewMarkPaidFromStart] = useState(true);
  const [newLoanNotes, setNewLoanNotes] = useState("");

  // Delete reason
  const [deleteReason, setDeleteReason] = useState("");

  const activeLoan = useMemo(() => loans.find((l) => l.status === "ACTIVE") ?? null, [loans]);
  const selectedLoan = useMemo(
    () => loans.find((l) => l.id === selectedLoanId) ?? activeLoan ?? loans[0] ?? null,
    [loans, selectedLoanId, activeLoan]
  );
  const latestLoan = useMemo(() => {
    const nonCancelled = loans.filter((l) => l.status !== "CANCELLED");
    return nonCancelled[0] ?? null;
  }, [loans]);
  const nextTermNumber = useMemo(() => {
    const maxTerm = loans.reduce((acc, l) => Math.max(acc, Number(l.term_number ?? 1)), 0);
    return maxTerm + 1;
  }, [loans]);

  const populateLoanForm = useCallback((loan: Loan | null) => {
    if (!loan) return;
    setEditStartDate(loan.start_date);
    setEditPrincipal(String(loan.principal_amount));
    setEditDaily(String(loan.daily_installment));
    setEditDuration(String(loan.duration_days));
    setEditTotalRepayable(String(loan.total_contractual_repayment));
    setEditLoanNotes(loan.notes ?? "");
    setSettlementAmt(String(loan.remaining_contractual_repayment ?? 0));
    setAdjustmentAmt("0");
    setFullAmountReceived(true);
    setAdjustmentReason("");
    setClosureRemarks("");
    setSyncPastDaily(false);
    setMarkPaidFromStart(true);
  }, []);

  const loadAll = useCallback(async (keepLoanId?: string | null) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [custRes, plansRes] = await Promise.all([
        fetch(`/api/customers/${customerId}`),
        fetch("/api/loan-plans"),
      ]);
      if (!custRes.ok) {
        const d = await custRes.json().catch(() => ({}));
        setErrorMsg(lang === "mr" ? d.message_mr || d.message || "लोड करताना त्रुटी" : d.message || "Failed to load user");
        return;
      }
      const cData = await custRes.json();
      const cust: Customer = cData.customer;
      const loanList: Loan[] = cData.loans ?? [];

      setCustomer(cust);
      setLoans(loanList);
      setCanDelete(Boolean(cData.canDelete));
      setPortfolioTotals(cData.portfolioTotals ?? EMPTY_TOTALS);
      setSupersededLoanIds(cData.supersededLoanIds ?? []);

      setFullName(cust.full_name ?? "");
      setMobile(cust.mobile_number ?? "");
      setAddress(cust.address ?? "");
      setReferenceId(cust.reference_id ?? "");
      setCustNotes(cust.notes ?? "");
      setCustStatus(cust.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE");

      const targetLoan =
        loanList.find((l) => l.id === (keepLoanId ?? initialLoanId)) ??
        loanList.find((l) => l.status === "ACTIVE") ??
        loanList[loanList.length - 1] ??
        null;

      setSelectedLoanId(targetLoan?.id ?? null);
      populateLoanForm(targetLoan);

      if (targetLoan) {
        const loanDetailRes = await fetch(`/api/loans/${targetLoan.id}`);
        if (loanDetailRes.ok) {
          const ld = await loanDetailRes.json();
          setCommittedPayments(ld.committedPayments ?? []);
          if (ld.portfolioTotals) setPortfolioTotals(ld.portfolioTotals);
          if (ld.supersededLoanIds) setSupersededLoanIds(ld.supersededLoanIds);
        }
      } else {
        setCommittedPayments([]);
      }

      if (plansRes.ok) {
        const pData = await plansRes.json();
        setPlans((pData.plans ?? []).filter((p: LoanPlan) => p.is_active));
      }
    } finally {
      setLoading(false);
    }
  }, [customerId, initialLoanId, lang, populateLoanForm]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSwitchLoanTerm = async (loanId: string) => {
    setSelectedLoanId(loanId);
    const l = loans.find((x) => x.id === loanId) ?? null;
    populateLoanForm(l);
    setConfirming(false);
    const res = await fetch(`/api/loans/${loanId}`);
    if (res.ok) {
      const ld = await res.json();
      setCommittedPayments(ld.committedPayments ?? []);
    }
  };

  const handleNewPlanSelect = (planId: string) => {
    setNewPlanId(planId);
    const p = plans.find((x) => x.id === planId);
    if (p) {
      setNewDuration(String(p.duration_days));
      if (Number(p.principal_amount) > 0) setNewPrincipal(String(p.principal_amount));
      setNewDaily(String(p.daily_installment));
      setNewTotalRepayable(String(p.total_contractual_repayment));
    }
  };

  const handleNewDailyOrDaysChange = (daily: string, days: string) => {
    setNewDaily(daily);
    setNewDuration(days);
    const dVal = Number(daily) || 0;
    const daysVal = Number.parseInt(days, 10) || 0;
    if (dVal > 0 && daysVal > 0) {
      setNewTotalRepayable(String(Math.round(dVal * daysVal * 100) / 100));
    }
  };

  const handleEditDailyOrDaysChange = (daily: string, days: string) => {
    setEditDaily(daily);
    setEditDuration(days);
    const dVal = Number(daily) || 0;
    const daysVal = Number.parseInt(days, 10) || 0;
    if (dVal > 0 && daysVal > 0) {
      setEditTotalRepayable(String(Math.round(dVal * daysVal * 100) / 100));
    }
  };

  // Impact previews
  const editImpact = useMemo(() => {
    if (!customer) return null;
    const hasLoanInput =
      Boolean(selectedLoan) &&
      Boolean(editStartDate) &&
      Number(editPrincipal) > 0 &&
      Number(editDaily) > 0 &&
      Number.parseInt(editDuration, 10) > 0 &&
      Number(editTotalRepayable) > 0;

    return computeUserEditImpact({
      oldCustomer: customer,
      newCustomer: {
        full_name: fullName,
        mobile_number: mobile,
        address,
        reference_id: referenceId || null,
        notes: custNotes || null,
        status: custStatus,
      },
      oldLoan: hasLoanInput ? selectedLoan : null,
      newLoan: hasLoanInput
        ? {
            start_date: editStartDate,
            principal_amount: Number(editPrincipal),
            daily_installment: Number(editDaily),
            duration_days: Number.parseInt(editDuration, 10),
            total_contractual_repayment: Number(editTotalRepayable),
            notes: editLoanNotes || null,
          }
        : null,
      committedPayments,
      markPaidFromStart,
      syncPastPaymentsToNewDaily: syncPastDaily,
      isSupersededLoan: selectedLoan ? supersededLoanIds.includes(selectedLoan.id) : false,
      portfolioBefore: portfolioTotals,
      todayIST,
    });
  }, [
    customer,
    selectedLoan,
    fullName,
    mobile,
    address,
    referenceId,
    custNotes,
    custStatus,
    editStartDate,
    editPrincipal,
    editDaily,
    editDuration,
    editTotalRepayable,
    editLoanNotes,
    committedPayments,
    markPaidFromStart,
    syncPastDaily,
    supersededLoanIds,
    portfolioTotals,
    todayIST,
  ]);

  const precloseImpact = useMemo(() => {
    if (!customer || !activeLoan) return null;
    return computePrecloseImpact({
      customerName: customer.full_name,
      loan: activeLoan,
      closureDate,
      fullAmountReceived,
      settlementAmount: Number(settlementAmt || 0),
      adjustmentAmount: Number(adjustmentAmt || 0),
      portfolioBefore: portfolioTotals,
    });
  }, [customer, activeLoan, closureDate, fullAmountReceived, settlementAmt, adjustmentAmt, portfolioTotals]);

  const newLoanImpact = useMemo(() => {
    if (!customer) return null;
    const pAmt = Number(newPrincipal || 0);
    const dAmt = Number(newDaily || 0);
    const days = Number.parseInt(newDuration || "0", 10);
    const tot = Number(newTotalRepayable || 0);
    if (pAmt <= 0 || dAmt <= 0 || days <= 0 || tot <= 0 || !newCollectionStartDate) return null;
    return computeNewLoanImpact({
      customerName: customer.full_name,
      nextTermNumber,
      previousLatestLoan: latestLoan,
      principalAmount: pAmt,
      dailyInstallment: dAmt,
      durationDays: days,
      totalRepayment: tot,
      disbursedDate: newDisbursedDate,
      dailyCollectionStartDate: newCollectionStartDate,
      markPaidFromStart: newMarkPaidFromStart,
      portfolioBefore: portfolioTotals,
      todayIST,
    });
  }, [
    customer,
    nextTermNumber,
    latestLoan,
    newPrincipal,
    newDaily,
    newDuration,
    newTotalRepayable,
    newDisbursedDate,
    newCollectionStartDate,
    newMarkPaidFromStart,
    portfolioTotals,
    todayIST,
  ]);

  // Actions
  const handleConfirmEditSave = async () => {
    if (!customer) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      let res: Response;
      if (selectedLoan) {
        res = await fetch(`/api/loans/${selectedLoan.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customer_name: fullName.trim(),
            mobile_number: mobile.trim(),
            address: address.trim(),
            reference_id: referenceId.trim() || null,
            customer_notes: custNotes.trim() || null,
            customer_status: custStatus,
            start_date: editStartDate,
            principal_amount: Number(editPrincipal),
            daily_installment: Number(editDaily),
            duration_days: Number.parseInt(editDuration, 10),
            total_contractual_repayment: Number(editTotalRepayable),
            notes: editLoanNotes.trim() || null,
            mark_paid_from_start: markPaidFromStart,
            sync_past_payments_to_new_daily: syncPastDaily,
            reason: editReason.trim() || "Admin edited user and loan details",
          }),
        });
      } else {
        res = await fetch(`/api/customers/${customer.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: fullName.trim(),
            mobile_number: mobile.trim(),
            address: address.trim(),
            reference_id: referenceId.trim() || null,
            notes: custNotes.trim() || null,
            status: custStatus,
            reason: editReason.trim() || "Admin edited customer details",
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        return;
      }
      onSuccess(
        lang === "mr"
          ? `${fullName.trim()} यांची माहिती व सर्व रकमा यशस्वीरीत्या अपडेट झाल्या.`
          : `Updated ${fullName.trim()} and recalculated all amounts successfully.`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmPreclose = async () => {
    if (!customer || !activeLoan) return;
    if (!fullAmountReceived && Number(adjustmentAmt) > 0 && !adjustmentReason.trim()) {
      setErrorMsg(
        lang === "mr"
          ? "सवलत / समायोजन असल्यास कारण लिहिणे आवश्यक आहे."
          : "Waiver/adjustment reason is required when giving a discount."
      );
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/loans/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loan_id: activeLoan.id,
          closure_type: "PRECLOSURE",
          closure_date: closureDate,
          settlement_amount: Number(settlementAmt),
          adjustment_amount: Number(adjustmentAmt),
          adjustment_reason: adjustmentReason.trim() || null,
          payment_mode: paymentMode,
          payment_reference: paymentRef.trim() || null,
          remarks:
            closureRemarks.trim() ||
            (fullAmountReceived
              ? "Preclosed — Full amount received"
              : "Preclosed with settlement adjustment"),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        return;
      }
      setConfirming(false);
      setPostCloseBanner(
        lang === "mr"
          ? `${activeLoan.loan_code} मुदतपूर्व बंद (रक्कम जमा) झाले. आता तुम्ही खालील बटनावरून नवीन कर्ज (Term #${nextTermNumber}) देऊ शकता.`
          : `${activeLoan.loan_code} is now PRECLOSED (Money Received). You can now give a new loan (Term #${nextTermNumber}) right from here.`
      );
      await loadAll(activeLoan.id);
      setTab("new_loan");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmNewLoan = async () => {
    if (!customer) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const plan = plans.find((p) => p.id === newPlanId);
      const res = await fetch("/api/loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: customer.id,
          plan_id: newPlanId || null,
          plan_name: plan?.name || `${newDuration} Days Plan`,
          principal_amount: Number(newPrincipal),
          daily_installment: Number(newDaily),
          duration_days: Number.parseInt(newDuration, 10),
          total_repayment: Number(newTotalRepayable),
          start_date: newCollectionStartDate,
          mark_paid_from_start: newMarkPaidFromStart,
          notes: newLoanNotes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        return;
      }
      onSuccess(
        lang === "mr"
          ? `नवीन कर्ज ${data.loan.loan_code} (Term #${data.loan.term_number}) तयार झाले.`
          : `New loan ${data.loan.loan_code} (Term #${data.loan.term_number}) started.`,
        data.loan.id
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!customer) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/customers/${customer.id}?reason=${encodeURIComponent(
          deleteReason.trim() || "Admin deleted untagged customer"
        )}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        return;
      }
      onSuccess(
        lang === "mr"
          ? `${customer.full_name} हा ग्राहक कायमस्वरूपी हटवला गेला.`
          : `Customer ${customer.full_name} deleted permanently.`
      );
    } finally {
      setSaving(false);
    }
  };

  const switchTab = (next: UserDialogTab) => {
    setTab(next);
    setConfirming(false);
    setErrorMsg(null);
  };

  const isDateChanged = Boolean(selectedLoan && editStartDate && editStartDate !== selectedLoan.start_date);
  const isDailyChanged = Boolean(
    selectedLoan && editDaily && Number(editDaily) !== Number(selectedLoan.daily_installment)
  );
  const editDisbursedDisplay = editStartDate ? getLoanDisbursedDate(editStartDate) : "";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-3 sm:p-4">
      <Card className="my-auto w-full max-w-3xl max-h-[94vh] overflow-y-auto bg-white shadow-2xl">
        <CardHeader className="sticky top-0 z-10 border-b bg-slate-50 px-4 py-3 sm:px-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base sm:text-lg text-slate-900">
                {customer?.full_name ?? t.common.loading}
                {customer && (
                  <span className="ml-2 font-mono text-xs font-normal text-primary">
                    {customer.customer_code}
                  </span>
                )}
              </CardTitle>
              <p className="text-[11px] text-slate-500">
                {lang === "mr"
                  ? "ग्राहकाची संपूर्ण माहिती, दैनिक वसुली दिनांक, मुदतपूर्व बंद, नवीन कर्ज टर्म किंवा हटवा"
                  : "Edit full user profile, daily collection date, preclose loan, give new loan term, or delete untagged user"}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              aria-label={t.common.close}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Action Tabs */}
          {!loading && customer && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={tab === "edit" ? "default" : "outline"}
                onClick={() => switchTab("edit")}
                className="h-8 gap-1 text-xs"
              >
                <Pencil className="h-3.5 w-3.5" />
                {lang === "mr" ? "संपूर्ण संपादन" : "Edit User & Loan"}
              </Button>
              {activeLoan && (
                <Button
                  type="button"
                  size="sm"
                  variant={tab === "preclose" ? "default" : "outline"}
                  onClick={() => switchTab("preclose")}
                  className="h-8 gap-1 text-xs"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {lang === "mr" ? "मुदतपूर्व बंद" : "Preclose Loan"}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant={tab === "new_loan" ? "default" : "outline"}
                onClick={() => switchTab("new_loan")}
                className="h-8 gap-1 text-xs"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {lang === "mr" ? `नवीन कर्ज (Term #${nextTermNumber})` : `New Loan (Term #${nextTermNumber})`}
              </Button>
              {canDelete && (
                <Button
                  type="button"
                  size="sm"
                  variant={tab === "delete" ? "destructive" : "outline"}
                  onClick={() => switchTab("delete")}
                  className="h-8 gap-1 text-xs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {lang === "mr" ? "ग्राहक हटवा" : "Delete User"}
                </Button>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-4 p-4 sm:p-5">
          {loading ? (
            <p className="py-8 text-center text-sm text-slate-500">{t.common.loading}</p>
          ) : !customer ? (
            <p className="py-8 text-center text-sm text-rose-700">{errorMsg || "User not found"}</p>
          ) : (
            <>
              {postCloseBanner && (
                <div className="flex items-start gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{postCloseBanner}</span>
                </div>
              )}

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* ======================= TAB 1: FULL EDIT ======================= */}
              {tab === "edit" && !confirming && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setErrorMsg(null);
                    setConfirming(true);
                  }}
                  className="space-y-4"
                >
                  {/* General Edit Disclaimer */}
                  <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900">
                    {lang === "mr"
                      ? "सूचना: तुम्ही येथे ग्राहकाची कोणतीही माहिती कधीही बदलू शकता. जतन करण्यापूर्वी तुम्हाला सर्व बदलांचे व एकूण रकमांवर होणाऱ्या परिणामाचे पुष्टी (Confirm) पान दिसेल."
                      : "Disclaimer: You can edit any field for this customer at any time. Before saving, a confirmation page will show every changed field and the exact impact on collection & overall totals."}
                  </div>

                  {/* Customer Profile Fields */}
                  <div className="space-y-3 rounded-lg border p-3.5">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      {lang === "mr" ? "ग्राहक माहिती" : "Customer Profile"}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.customers.fullName} *</label>
                        <Input
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.customers.mobileNumber}</label>
                        <Input
                          value={mobile}
                          onChange={(e) => setMobile(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.customers.address}</label>
                        <Input
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.customers.referenceId}</label>
                        <Input
                          value={referenceId}
                          onChange={(e) => setReferenceId(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.common.status}</label>
                        <Select
                          value={custStatus}
                          onChange={(e) => setCustStatus(e.target.value as "ACTIVE" | "ARCHIVED")}
                          className="h-9"
                        >
                          <option value="ACTIVE">{t.statuses.ACTIVE}</option>
                          <option value="ARCHIVED">{t.statuses.ARCHIVED}</option>
                        </Select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.common.notes}</label>
                        <Input
                          value={custNotes}
                          onChange={(e) => setCustNotes(e.target.value)}
                          className="h-9"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Loan Fields (if customer has any loan) */}
                  {selectedLoan && (
                    <div className="space-y-3 rounded-lg border p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
                            {lang === "mr"
                              ? `कर्ज तपशील (${selectedLoan.loan_code} • Term #${selectedLoan.term_number ?? 1})`
                              : `Loan Details (${selectedLoan.loan_code} • Term #${selectedLoan.term_number ?? 1})`}
                          </p>
                          <StatusBadge status={selectedLoan.status} />
                          {supersededLoanIds.includes(selectedLoan.id) && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                              {lang === "mr" ? "फक्त इतिहासासाठी" : "History Only"}
                            </span>
                          )}
                        </div>
                        {loans.length > 1 && (
                          <Select
                            value={selectedLoan.id}
                            onChange={(e) => handleSwitchLoanTerm(e.target.value)}
                            className="h-8 w-auto text-xs"
                          >
                            {loans.map((l) => (
                              <option key={l.id} value={l.id}>
                                Term #{l.term_number ?? 1} — {l.loan_code} ({l.status})
                              </option>
                            ))}
                          </Select>
                        )}
                      </div>

                      {/* 1-day difference note */}
                      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                        {lang === "mr"
                          ? "महत्वाची नोंद: खालील 'दैनिक वसुली सुरुवात दिनांक' ही ज्या तारखेपासून दररोजचे पैसे येत आहेत ती तारीख आहे. कर्ज दिलेला दिनांक व दैनिक वसुली सुरुवात दिनांक यात 1 दिवसाचा फरक असतो (कर्ज आज दिले तर दैनिक वसुली उद्यापासून सुरू होते)."
                          : "Important Note: 'Daily Collection Start Date' is the date from which daily money starts coming in. Loan Given Date and Daily Collection Start Date have a 1-day difference (if loan is given today, daily collection starts tomorrow)."}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-slate-700">
                            {lang === "mr"
                              ? "कर्ज दिलेला दिनांक (वसुलीच्या 1 दिवस आधी)"
                              : "Loan Given Date (1 day before collection)"}
                          </label>
                          <Input
                            type="date"
                            value={editDisbursedDisplay}
                            onChange={(e) => {
                              if (e.target.value) {
                                setEditStartDate(getCollectionStartFromDisbursedDate(e.target.value));
                              }
                            }}
                            className="h-9"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-primary">
                            {lang === "mr"
                              ? "दैनिक वसुली सुरुवात दिनांक *"
                              : "Daily Collection Start Date *"}
                          </label>
                          <Input
                            type="date"
                            required
                            value={editStartDate}
                            onChange={(e) => setEditStartDate(e.target.value)}
                            className="h-9 border-primary/50"
                          />
                        </div>
                      </div>

                      {/* Prompt when Daily Collection Start Date changes */}
                      {isDateChanged && (
                        <div className="space-y-2 rounded-md border-2 border-amber-400 bg-amber-50 p-3 text-xs text-amber-950">
                          <p className="font-bold">
                            {lang === "mr"
                              ? `दैनिक वसुली सुरुवात दिनांक ${formatDateDDMMYYYY(selectedLoan.start_date)} → ${formatDateDDMMYYYY(editStartDate)} बदलली आहे!`
                              : `Daily Collection Start Date changed from ${formatDateDDMMYYYY(selectedLoan.start_date)} → ${formatDateDDMMYYYY(editStartDate)}!`}
                          </p>
                          <p>
                            {lang === "mr"
                              ? "या नवीन तारखेपासून आजपर्यंतची दैनिक वसुली जमा (Received/Paid) म्हणून नोंदवायची का? यामुळे या ग्राहकाची आणि एकूण जमा रक्कम अपडेट होईल:"
                              : "Do you want to mark daily payment collections as RECEIVED (Paid) from this new date till today? This will update the user's and overall total collected money:"}
                          </p>
                          <div className="flex flex-col gap-1.5 pt-1">
                            <label className="flex items-start gap-2 rounded border border-amber-300 bg-white p-2 cursor-pointer">
                              <input
                                type="radio"
                                name="markPaidFromStart"
                                checked={markPaidFromStart}
                                onChange={() => setMarkPaidFromStart(true)}
                                className="mt-0.5"
                              />
                              <span>
                                <strong>
                                  {lang === "mr"
                                    ? "होय — नवीन तारखेपासून आजपर्यंत जमा (Paid) नोंदवा"
                                    : "Yes — Mark daily collections received from new date till today"}
                                </strong>
                                <span className="block text-[11px] text-slate-600">
                                  {editImpact
                                    ? `${editImpact.daysElapsedTillToday} ${lang === "mr" ? "दिवस" : "day(s)"} × ${formatINR(Number(editDaily || 0))} = ${formatINR(editImpact.newReceived)}`
                                    : ""}
                                </span>
                              </span>
                            </label>
                            <label className="flex items-start gap-2 rounded border border-amber-300 bg-white p-2 cursor-pointer">
                              <input
                                type="radio"
                                name="markPaidFromStart"
                                checked={!markPaidFromStart}
                                onChange={() => setMarkPaidFromStart(false)}
                                className="mt-0.5"
                              />
                              <span>
                                <strong>
                                  {lang === "mr"
                                    ? "नाही — फक्त नवीन तारखेतील आधीच्या वैध नोंदी ठेवा"
                                    : "No — Keep only existing valid payments inside the new date range"}
                                </strong>
                                <span className="block text-[11px] text-slate-600">
                                  {lang === "mr"
                                    ? "उर्वरित दिवस प्रलंबित राहतील."
                                    : "Other dates remain pending."}
                                </span>
                              </span>
                            </label>
                          </div>
                        </div>
                      )}

                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="mb-1 block text-xs font-semibold">{t.loans.originalPrincipal} (₹) *</label>
                          <Input
                            type="number"
                            min="1"
                            step="0.01"
                            required
                            value={editPrincipal}
                            onChange={(e) => setEditPrincipal(e.target.value)}
                            className="h-9"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold">{t.loans.dailyInstallment} (₹) *</label>
                          <Input
                            type="number"
                            min="1"
                            step="0.01"
                            required
                            value={editDaily}
                            onChange={(e) => handleEditDailyOrDaysChange(e.target.value, editDuration)}
                            className="h-9"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold">{t.loans.durationDays} *</label>
                          <div className="flex gap-1">
                            {[30, 45, 60].map((d) => (
                              <Button
                                key={d}
                                type="button"
                                size="sm"
                                variant={editDuration === String(d) ? "default" : "outline"}
                                onClick={() => handleEditDailyOrDaysChange(editDaily, String(d))}
                                className="h-9 px-2 text-[11px]"
                              >
                                {d}
                              </Button>
                            ))}
                            <Input
                              type="number"
                              min="1"
                              max="3650"
                              required
                              value={editDuration}
                              onChange={(e) => handleEditDailyOrDaysChange(editDaily, e.target.value)}
                              className="h-9 w-16"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold">{t.loans.totalContractualRepayment} (₹) *</label>
                          <Input
                            type="number"
                            min="1"
                            step="0.01"
                            required
                            value={editTotalRepayable}
                            onChange={(e) => setEditTotalRepayable(e.target.value)}
                            className="h-9"
                          />
                        </div>
                      </div>

                      {!isDateChanged && isDailyChanged && (
                        <label className="flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          <input
                            type="checkbox"
                            checked={syncPastDaily}
                            onChange={(e) => setSyncPastDaily(e.target.checked)}
                          />
                          {lang === "mr"
                            ? `मागील आजपर्यंतच्या जमा दिवसांची रक्कमही नवीन दैनिक हप्ता (${formatINR(Number(editDaily || 0))}) नुसार अपडेट करा`
                            : `Also update past paid days till today to the new daily amount (${formatINR(Number(editDaily || 0))})`}
                        </label>
                      )}

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-semibold">
                            {lang === "mr" ? "कर्ज टीप" : "Loan Notes"}
                          </label>
                          <Input
                            value={editLoanNotes}
                            onChange={(e) => setEditLoanNotes(e.target.value)}
                            className="h-9"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold">{t.common.reason}</label>
                          <Input
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder={lang === "mr" ? "बदलाचे कारण" : "Reason for change"}
                            className="h-9"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between gap-2 pt-1">
                    <Button type="button" variant="outline" onClick={onClose}>
                      {t.common.cancel}
                    </Button>
                    <Button type="submit" disabled={!editImpact || editImpact.changedFields.length === 0}>
                      {lang === "mr" ? "बदल तपासा व पुष्टी करा →" : "Review & Confirm Changes →"}
                    </Button>
                  </div>
                </form>
              )}

              {/* ======================= TAB 1 STEP 2: CONFIRM EDIT ======================= */}
              {tab === "edit" && confirming && editImpact && (
                <div className="space-y-4">
                  <div className="rounded-md border-2 border-amber-400 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <p className="mb-1 font-bold text-sm">
                      {lang === "mr"
                        ? "कृपया जतन करण्यापूर्वी बदलांची खात्री करा"
                        : "Confirm All Changes Before Saving"}
                    </p>
                    <p className="leading-relaxed">
                      {lang === "mr" ? editImpact.disclaimerMr : editImpact.disclaimerEn}
                    </p>
                  </div>

                  {/* Changed Fields Table */}
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                        <tr>
                          <th className="px-3 py-2">{lang === "mr" ? "बदललेला रकाना" : "Changed Field"}</th>
                          <th className="px-3 py-2">{lang === "mr" ? "जुने मूल्य" : "Old Value"}</th>
                          <th className="px-3 py-2">{lang === "mr" ? "नवीन मूल्य" : "New Value"}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {editImpact.changedFields.map((f) => (
                          <tr key={f.key}>
                            <td className="px-3 py-2 font-medium text-slate-700">
                              {lang === "mr" ? f.labelMr : f.labelEn}
                            </td>
                            <td className="px-3 py-2 text-slate-500 line-through">{f.oldValue}</td>
                            <td className="px-3 py-2 font-bold text-primary">{f.newValue}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {selectedLoan && !editImpact.isSupersededLoan && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-bold text-slate-700">
                        {lang === "mr"
                          ? "एकूण सर्व रकमांवर होणारा परिणाम"
                          : "Impact on Overall Portfolio Totals"}
                      </p>
                      <PortfolioImpactTable delta={editImpact.portfolio} lang={lang} />
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={() => setConfirming(false)} className="gap-1.5">
                      <ArrowLeft className="h-4 w-4" />
                      {lang === "mr" ? "मागे जा व सुधारा" : "Back to Edit"}
                    </Button>
                    <Button type="button" onClick={handleConfirmEditSave} disabled={saving} className="gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      {saving
                        ? t.common.loading
                        : lang === "mr"
                        ? "खात्री करा व जतन करा"
                        : "Confirm & Save Changes"}
                    </Button>
                  </div>
                </div>
              )}

              {/* ======================= TAB 2: PRECLOSE LOAN ======================= */}
              {tab === "preclose" && activeLoan && !confirming && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setErrorMsg(null);
                    if (precloseImpact && !precloseImpact.isBalanced) {
                      setErrorMsg(
                        lang === "mr"
                          ? "जमा रक्कम + सवलत आणि एकूण बाकी रक्कम जुळणे आवश्यक आहे."
                          : "Settlement amount + adjustment must equal exact remaining balance."
                      );
                      return;
                    }
                    setConfirming(true);
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
                    <p className="font-bold">
                      {lang === "mr"
                        ? `कर्ज बंद करण्यासाठी ${customer.full_name} यांच्याकडून संपूर्ण बाकी रक्कम (${formatINR(activeLoan.remaining_contractual_repayment)}) जमा झाली आहे का?`
                        : `Has the full remaining amount (${formatINR(activeLoan.remaining_contractual_repayment)}) been received from ${customer.full_name} to close this loan?`}
                    </p>
                    <p className="mt-1 text-xs text-amber-900">
                      {lang === "mr"
                        ? `कर्ज क्र. ${activeLoan.loan_code} • दिले: ${formatDateDDMMYYYY(getLoanDisbursedDate(activeLoan.start_date))} • वसुली सुरू: ${formatDateDDMMYYYY(activeLoan.start_date)} • कालावधी: ${activeLoan.duration_days} दिवस`
                        : `Loan ${activeLoan.loan_code} • Given: ${formatDateDDMMYYYY(getLoanDisbursedDate(activeLoan.start_date))} • Start: ${formatDateDDMMYYYY(activeLoan.start_date)} • Duration: ${activeLoan.duration_days}d`}
                    </p>
                    <p className="mt-0.5 text-xs text-amber-900">
                      {lang === "mr"
                        ? `एकूण येणे ${formatINR(activeLoan.total_contractual_repayment)} • जमा ${formatINR(activeLoan.total_actual_received)} • बाकी ${formatINR(activeLoan.remaining_contractual_repayment)} (बंद दिनांकाचा ${formatINR(activeLoan.daily_installment)} हप्ता धरून)`
                        : `Receivable ${formatINR(activeLoan.total_contractual_repayment)} • Received ${formatINR(activeLoan.total_actual_received)} • Full Closure ${formatINR(activeLoan.remaining_contractual_repayment)} (includes closure-date installment of ${formatINR(activeLoan.daily_installment)})`}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer hover:bg-slate-50">
                      <input
                        type="radio"
                        checked={fullAmountReceived}
                        onChange={() => {
                          setFullAmountReceived(true);
                          setSettlementAmt(String(activeLoan.remaining_contractual_repayment));
                          setAdjustmentAmt("0");
                          setAdjustmentReason("");
                        }}
                        className="mt-0.5"
                      />
                      <span className="text-xs">
                        <strong>
                          {lang === "mr"
                            ? `होय — संपूर्ण रक्कम ${formatINR(activeLoan.remaining_contractual_repayment)} जमा झाली आहे`
                            : `Yes — Full amount ${formatINR(activeLoan.remaining_contractual_repayment)} received`}
                        </strong>
                        <span className="block text-slate-500">
                          {lang === "mr"
                            ? "कर्ज 'मुदतपूर्व बंद (रक्कम जमा)' म्हणून बंद केले जाईल."
                            : "Loan will be marked as PRECLOSED (Money Received)."}
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer hover:bg-slate-50">
                      <input
                        type="radio"
                        checked={!fullAmountReceived}
                        onChange={() => setFullAmountReceived(false)}
                        className="mt-0.5"
                      />
                      <span className="text-xs">
                        <strong>
                          {lang === "mr"
                            ? "काही रक्कम जमा + सवलत / तडजोड (Waiver)"
                            : "Partial amount received + Waiver / Settlement discount"}
                        </strong>
                      </span>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.settlementAmount} (₹) *</label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        readOnly={fullAmountReceived}
                        value={settlementAmt}
                        onChange={(e) => {
                          const s = e.target.value;
                          setSettlementAmt(s);
                          const diff = Math.max(
                            0,
                            Math.round((Number(activeLoan.remaining_contractual_repayment) - Number(s || 0)) * 100) / 100
                          );
                          setAdjustmentAmt(String(diff));
                        }}
                        className="h-9"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.adjustmentAmount} (₹)</label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        readOnly={fullAmountReceived}
                        value={adjustmentAmt}
                        onChange={(e) => setAdjustmentAmt(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    {!fullAmountReceived && Number(adjustmentAmt) > 0 && (
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-xs font-semibold">{t.loans.adjustmentReason} *</label>
                        <Input
                          required
                          value={adjustmentReason}
                          onChange={(e) => setAdjustmentReason(e.target.value)}
                          placeholder={lang === "mr" ? "सवलतीचे कारण" : "Mandatory reason for discount/waiver"}
                          className="h-9"
                        />
                      </div>
                    )}
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.closedDate} *</label>
                      <Input
                        type="date"
                        required
                        value={closureDate}
                        onChange={(e) => setClosureDate(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.paymentMode}</label>
                      <Select
                        value={paymentMode}
                        onChange={(e) =>
                          setPaymentMode(e.target.value as "CASH" | "UPI" | "BANK_TRANSFER" | "OTHER")
                        }
                        className="h-9"
                      >
                        <option value="CASH">CASH</option>
                        <option value="UPI">UPI</option>
                        <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                        <option value="OTHER">OTHER</option>
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.paymentReference}</label>
                      <Input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} className="h-9" />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">{t.loans.remarks}</label>
                      <Input value={closureRemarks} onChange={(e) => setClosureRemarks(e.target.value)} className="h-9" />
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={onClose}>
                      {t.common.cancel}
                    </Button>
                    <Button type="submit">
                      {lang === "mr" ? "तपशील तपासा व पुष्टी करा →" : "Review & Confirm Preclosure →"}
                    </Button>
                  </div>
                </form>
              )}

              {/* ======================= TAB 2 STEP 2: CONFIRM PRECLOSE ======================= */}
              {tab === "preclose" && activeLoan && confirming && precloseImpact && (
                <div className="space-y-4">
                  <div className="rounded-md border-2 border-amber-400 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <p className="mb-1 text-sm font-bold">
                      {lang === "mr" ? "मुदतपूर्व कर्ज बंद पुष्टी" : "Confirm Preclosure"}
                    </p>
                    <p>{lang === "mr" ? precloseImpact.disclaimerMr : precloseImpact.disclaimerEn}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-md border bg-slate-50 p-3 text-xs sm:grid-cols-4">
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "आधी जमा" : "Received Before"}</span>
                      <p className="font-bold">{formatINR(precloseImpact.oldReceived)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "आता जमा" : "Settlement Now"}</span>
                      <p className="font-bold text-emerald-700">{formatINR(Number(settlementAmt))}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "बंद झाल्यावर एकूण जमा" : "Total Received"}</span>
                      <p className="font-bold text-emerald-700">{formatINR(precloseImpact.newReceived)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "नवीन स्थिती" : "New Status"}</span>
                      <p className="font-bold text-primary">PRECLOSED</p>
                    </div>
                  </div>

                  <PortfolioImpactTable delta={precloseImpact.portfolio} lang={lang} />

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={() => setConfirming(false)} className="gap-1.5">
                      <ArrowLeft className="h-4 w-4" />
                      {t.common.back}
                    </Button>
                    <Button type="button" onClick={handleConfirmPreclose} disabled={saving} className="gap-1.5">
                      <Lock className="h-4 w-4" />
                      {saving
                        ? t.common.loading
                        : lang === "mr"
                        ? "पुष्टी करा व बंद (रक्कम जमा) करा"
                        : "Confirm & Mark Closed (Money Received)"}
                    </Button>
                  </div>
                </div>
              )}

              {/* ======================= TAB 3: NEW LOAN (TERM #N) ======================= */}
              {tab === "new_loan" && !confirming && (
                activeLoan ? (
                  <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                      <div>
                        <p className="font-bold">{t.customers.activeLoanBlock}</p>
                        <p className="mt-1 text-xs">
                          {activeLoan.loan_code} (Term #{activeLoan.term_number ?? 1}) •{" "}
                          {t.loans.remainingContractualRepayment}:{" "}
                          <strong>{formatINR(activeLoan.remaining_contractual_repayment)}</strong>
                        </p>
                      </div>
                    </div>
                    <Button type="button" size="sm" onClick={() => switchTab("preclose")} className="gap-1.5">
                      <Lock className="h-3.5 w-3.5" />
                      {lang === "mr"
                        ? "आधी चालू कर्ज मुदतपूर्व बंद करा"
                        : "Preclose Current Loan First"}
                    </Button>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setErrorMsg(null);
                      setConfirming(true);
                    }}
                    className="space-y-4"
                  >
                    <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-900">
                      {lang === "mr"
                        ? `नवीन कर्ज Term #${nextTermNumber} सुरू झाल्यावर मागील सर्व कर्जे फक्त इतिहासासाठी (History Only) जतन राहतील आणि कोणत्याही एकूण गणनेत धरली जाणार नाहीत. कर्ज आज दिले तर दैनिक वसुली उद्यापासून सुरू होते (1 दिवसाचा फरक).`
                        : `Starting new loan Term #${nextTermNumber} keeps all previous loan(s) in history for tracking ONLY (excluded from all calculations). Loan given date and daily collection start date have a 1-day difference by default.`}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.loans.plan}</label>
                        <Select
                          value={newPlanId}
                          onChange={(e) => handleNewPlanSelect(e.target.value)}
                          className="h-9"
                        >
                          <option value="">{lang === "mr" ? "+ कस्टम योजना (नवीन योजना जतन होईल)" : "+ Custom Plan (auto-saves for future use)"}</option>
                          {plans.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.plan_uid} — {p.name} ({p.duration_days}d, {formatINR(p.total_contractual_repayment)})
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.loans.durationDays} *</label>
                        <div className="flex gap-1">
                          {[30, 45, 60].map((d) => (
                            <Button
                              key={d}
                              type="button"
                              size="sm"
                              variant={newDuration === String(d) ? "default" : "outline"}
                              onClick={() => handleNewDailyOrDaysChange(newDaily, String(d))}
                              className="h-9 px-2.5"
                            >
                              {d}d
                            </Button>
                          ))}
                          <Input
                            type="number"
                            min="1"
                            required
                            value={newDuration}
                            onChange={(e) => handleNewDailyOrDaysChange(newDaily, e.target.value)}
                            className="h-9 w-20"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.loans.originalPrincipal} (₹) *</label>
                        <Input
                          type="number"
                          min="1"
                          step="0.01"
                          required
                          value={newPrincipal}
                          onChange={(e) => setNewPrincipal(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.loans.dailyInstallment} (₹) *</label>
                        <Input
                          type="number"
                          min="1"
                          step="0.01"
                          required
                          value={newDaily}
                          onChange={(e) => handleNewDailyOrDaysChange(e.target.value, newDuration)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.loans.totalContractualRepayment} (₹) *</label>
                        <Input
                          type="number"
                          min="1"
                          step="0.01"
                          required
                          value={newTotalRepayable}
                          onChange={(e) => setNewTotalRepayable(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.common.notes}</label>
                        <Input
                          value={newLoanNotes}
                          onChange={(e) => setNewLoanNotes(e.target.value)}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">
                          {lang === "mr" ? "कर्ज दिलेला दिनांक (आज)" : "Loan Given Date"} *
                        </label>
                        <Input
                          type="date"
                          required
                          value={newDisbursedDate}
                          onChange={(e) => {
                            const d = e.target.value;
                            setNewDisbursedDate(d);
                            if (d) setNewCollectionStartDate(getCollectionStartFromDisbursedDate(d));
                          }}
                          className="h-9"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-primary">
                          {lang === "mr" ? "दैनिक वसुली सुरुवात दिनांक (उद्यापासून)" : "Daily Collection Start Date"} *
                        </label>
                        <Input
                          type="date"
                          required
                          value={newCollectionStartDate}
                          onChange={(e) => setNewCollectionStartDate(e.target.value)}
                          className="h-9 border-primary/50"
                        />
                      </div>
                    </div>

                    {newCollectionStartDate <= todayIST && (
                      <label className="flex items-center gap-2 rounded border bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={newMarkPaidFromStart}
                          onChange={(e) => setNewMarkPaidFromStart(e.target.checked)}
                        />
                        {lang === "mr"
                          ? "दैनिक वसुली सुरुवात तारखेपासून आजपर्यंतचे हप्ते जमा (Paid) नोंदवा"
                          : "Mark daily payments as received from daily collection start date till today"}
                      </label>
                    )}

                    <div className="flex flex-wrap justify-between gap-2 pt-2">
                      <Button type="button" variant="outline" onClick={onClose}>
                        {t.common.cancel}
                      </Button>
                      <Button type="submit" disabled={!newLoanImpact}>
                        {lang === "mr" ? "तपशील तपासा व पुष्टी करा →" : "Review & Confirm New Loan →"}
                      </Button>
                    </div>
                  </form>
                )
              )}

              {/* ======================= TAB 3 STEP 2: CONFIRM NEW LOAN ======================= */}
              {tab === "new_loan" && confirming && newLoanImpact && (
                <div className="space-y-4">
                  <div className="rounded-md border-2 border-sky-400 bg-sky-50 p-3.5 text-xs text-sky-950">
                    <p className="mb-1 text-sm font-bold">
                      {lang === "mr"
                        ? `नवीन कर्ज Term #${nextTermNumber} पुष्टी`
                        : `Confirm New Loan Term #${nextTermNumber}`}
                    </p>
                    <p>{lang === "mr" ? newLoanImpact.disclaimerMr : newLoanImpact.disclaimerEn}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-md border bg-slate-50 p-3 text-xs sm:grid-cols-4">
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "कर्ज दिले" : "Loan Given"}</span>
                      <p className="font-bold">{formatDateDDMMYYYY(newDisbursedDate)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "वसुली सुरू" : "Collection Starts"}</span>
                      <p className="font-bold text-primary">{formatDateDDMMYYYY(newCollectionStartDate)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "पूर्ण दिनांक" : "End Date"}</span>
                      <p className="font-bold">{formatDateDDMMYYYY(newLoanImpact.expectedEndDate)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{lang === "mr" ? "आजपर्यंत जमा" : "Received Till Date"}</span>
                      <p className="font-bold text-emerald-700">{formatINR(newLoanImpact.newReceived)}</p>
                    </div>
                  </div>

                  <PortfolioImpactTable delta={newLoanImpact.portfolio} lang={lang} />

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={() => setConfirming(false)} className="gap-1.5">
                      <ArrowLeft className="h-4 w-4" />
                      {t.common.back}
                    </Button>
                    <Button type="button" onClick={handleConfirmNewLoan} disabled={saving} className="gap-1.5">
                      <PlusCircle className="h-4 w-4" />
                      {saving
                        ? t.common.loading
                        : lang === "mr"
                        ? `पुष्टी करा व Term #${nextTermNumber} सुरू करा`
                        : `Confirm & Start Term #${nextTermNumber}`}
                    </Button>
                  </div>
                </div>
              )}

              {/* ======================= TAB 4: DELETE UNTAGGED USER ======================= */}
              {tab === "delete" && (
                <div className="space-y-4">
                  {canDelete ? (
                    <>
                      <div className="rounded-md border-2 border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-900">
                        <p className="mb-1 text-sm font-bold">
                          {lang === "mr"
                            ? "ग्राहक कायमस्वरूपी हटवण्याची पुष्टी"
                            : "Confirm Permanent Deletion"}
                        </p>
                        <p>
                          {lang === "mr"
                            ? `${customer.full_name} (${customer.customer_code}) यांना कोणतेही कर्ज जोडलेले नाही. हा ग्राहक कायमस्वरूपी हटवला जाईल. यामुळे कोणत्याही आर्थिक रकमेवर किंवा एकूण वसुलीवर परिणाम होणार नाही.`
                            : `${customer.full_name} (${customer.customer_code}) is not tagged to any loan or payment. Confirming will permanently delete this user with ZERO impact on financial totals. An immutable audit log will be saved.`}
                        </p>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold">{t.common.reason}</label>
                        <Input
                          value={deleteReason}
                          onChange={(e) => setDeleteReason(e.target.value)}
                          placeholder={lang === "mr" ? "हटवण्याचे कारण" : "Reason for deletion"}
                          className="h-9"
                        />
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 pt-2">
                        <Button type="button" variant="outline" onClick={onClose}>
                          {t.common.cancel}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          onClick={handleConfirmDelete}
                          disabled={saving}
                          className="gap-1.5"
                        >
                          <Trash2 className="h-4 w-4" />
                          {saving
                            ? t.common.loading
                            : lang === "mr"
                            ? "खात्री करा व ग्राहक हटवा"
                            : "Confirm & Delete User"}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
                      {t.customers.cannotDeleteHistory}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

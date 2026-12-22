"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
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
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { getLoanDisbursedDate, getCollectionStartFromDisbursedDate } from "@/lib/calculations/user-edit-preview";
import { UserManagementDialog, type UserDialogTab } from "@/components/UserManagementDialog";
import type { Customer, Loan, LoanPlan } from "@/types/database";
import { Search, UserPlus, AlertCircle, ChevronRight, Pencil, AlertTriangle, Trash2, PlusCircle } from "lucide-react";

interface CustomerWithLoans extends Customer {
  loans?: Loan[];
}

function CustomersInner() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const openCreateParam = searchParams.get("new") === "1";

  const [q, setQ] = useState(initialQ);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [customers, setCustomers] = useState<CustomerWithLoans[]>([]);
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(openCreateParam);

  // Unified UserManagementDialog state (edit everything, preclose, new loan, delete untagged)
  const [dialogCustomerId, setDialogCustomerId] = useState<string | null>(null);
  const [dialogLoanId, setDialogLoanId] = useState<string | null>(null);
  const [dialogTab, setDialogTab] = useState<UserDialogTab>("edit");

  // Unified Customer + Loan (including historical data) form state
  const [fullName, setFullName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [address, setAddress] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [durationDays, setDurationDays] = useState("45");
  const [principalAmount, setPrincipalAmount] = useState("");
  const [dailyAmount, setDailyAmount] = useState("");
  const [totalReceivable, setTotalReceivable] = useState("");
  const [disbursedDate, setDisbursedDate] = useState(getTodayIST());
  const [startDate, setStartDate] = useState(getCollectionStartFromDisbursedDate(getTodayIST()));
  const [historicalReceived, setHistoricalReceived] = useState("0");
  const [markPaidFromStart, setMarkPaidFromStart] = useState(true);
  const [allowExistingClosed, setAllowExistingClosed] = useState(false);
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [custRes, planRes] = await Promise.all([
        fetch(`/api/customers?q=${encodeURIComponent(q)}&status=ALL`),
        fetch("/api/loan-plans"),
      ]);
      if (custRes.ok) {
        const data = await custRes.json();
        setCustomers(data.customers ?? []);
      }
      if (planRes.ok) {
        const pData = await planRes.json();
        setPlans((pData.plans ?? []).filter((p: LoanPlan) => p.is_active));
      }
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePlanSelect = (planId: string) => {
    setSelectedPlanId(planId);
    const plan = plans.find((p) => p.id === planId);
    if (plan) {
      setDurationDays(String(plan.duration_days));
      if (Number(plan.principal_amount) > 0) {
        setPrincipalAmount(String(plan.principal_amount));
      }
      setDailyAmount(String(plan.daily_installment));
      setTotalReceivable(String(plan.total_contractual_repayment));
    }
  };

  // Auto-sync total receivable when daily or duration changes
  const handleDailyOrDurationChange = (nextDaily: string, nextDays: string) => {
    setDailyAmount(nextDaily);
    setDurationDays(nextDays);
    const dVal = Number(nextDaily) || 0;
    const daysVal = Number.parseInt(nextDays, 10) || 0;
    if (dVal > 0 && daysVal > 0) {
      setTotalReceivable(String(Math.round(dVal * daysVal * 100) / 100));
    }
  };

  const duplicateNameMatch = customers.find(
    (c) => c.full_name.trim().toLowerCase() === fullName.trim().toLowerCase()
  );
  const duplicateHasActiveLoan = Boolean(
    duplicateNameMatch?.loans?.some((l) => l.status === "ACTIVE")
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (duplicateNameMatch && duplicateHasActiveLoan) {
      setFeedback({
        type: "err",
        text:
          lang === "mr"
            ? `"${fullName}" या नावाचे सक्रिय कर्ज आधीच चालू आहे. दुबार नोंद जतन करता येणार नाही.`
            : `Duplicate entry: "${fullName}" already has an active loan and cannot be saved again.`,
      });
      return;
    }

    if (duplicateNameMatch && !allowExistingClosed) {
      setFeedback({
        type: "err",
        text:
          lang === "mr"
            ? `"${fullName}" हे नाव आधीच अस्तित्वात आहे. जुने कर्ज बंद असल्यास नवीन टर्मसाठी खालील पर्याय निवडा.`
            : `Duplicate name "${fullName}" already exists. If their previous loan is completed, check "Add new loan term for existing closed customer".`,
      });
      return;
    }

    setSubmitting(true);
    try {
      const selectedPlan = plans.find((p) => p.id === selectedPlanId);
      const res = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          mobile_number: mobileNumber.trim(),
          address: address.trim(),
          registration_date: disbursedDate,
          notes: notes || null,
          create_loan: true,
          allow_existing_closed_customer: allowExistingClosed,
          plan_id: selectedPlanId || null,
          plan_name: selectedPlan?.name || `${durationDays} Days Plan`,
          principal_amount: Number(principalAmount),
          daily_installment: Number(dailyAmount),
          duration_days: Number.parseInt(durationDays, 10),
          total_repayment: totalReceivable
            ? Number(totalReceivable)
            : Number(dailyAmount) * Number.parseInt(durationDays, 10),
          start_date: startDate,
          historical_received: Number(historicalReceived || 0),
          mark_paid_from_start: markPaidFromStart,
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
            ? `जतन झाले: ${data.customer.full_name} (${data.loan?.loan_code ?? data.customer.customer_code})`
            : `Saved: ${data.customer.full_name} (${data.loan?.loan_code ?? data.customer.customer_code})`,
      });
      setFullName("");
      setMobileNumber("");
      setAddress("");
      setPrincipalAmount("");
      setDailyAmount("");
      setTotalReceivable("");
      setHistoricalReceived("0");
      setAllowExistingClosed(false);
      setNotes("");
      setShowCreate(false);
      loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const openUserDialog = (
    c: CustomerWithLoans,
    e: React.MouseEvent,
    tab: UserDialogTab = "edit",
    loanId?: string | null
  ) => {
    e.stopPropagation();
    setDialogCustomerId(c.id);
    setDialogLoanId(loanId ?? null);
    setDialogTab(tab);
  };

  const todayIST = getTodayIST();
  const isAdmin = profile?.role === "ADMIN";

  // Build rows with latest/active loan summary
  const rows = customers
    .map((c) => {
      const loansList = c.loans ?? [];
      const activeLoan = loansList.find((l) => l.status === "ACTIVE");
      const primaryLoan = activeLoan ?? loansList[0] ?? null;
      return { customer: c, primaryLoan, loansCount: loansList.length };
    })
    .filter(({ primaryLoan }) => {
      if (statusFilter === "ALL") return true;
      if (!primaryLoan) return false;
      return primaryLoan.status === statusFilter;
    });

  const openCustomerInLoans = (customerId: string, loanId?: string) => {
    const query = loanId
      ? `/loans?customerId=${customerId}&loanId=${loanId}`
      : `/loans?customerId=${customerId}`;
    router.push(query);
  };

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.customers.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">{t.customers.subtitle}</p>
          </div>
          {isAdmin && (
            <Button onClick={() => setShowCreate(!showCreate)} className="h-10 gap-1.5">
              <UserPlus className="h-4 w-4" />
              {t.customers.addNew}
            </Button>
          )}
        </div>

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

        {isAdmin && showCreate && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t.customers.addNew}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="mb-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                {t.customers.uniqueNameNotice}
              </div>

              <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.customers.fullName} *</label>
                  <Input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={lang === "mr" ? "उदा. राहुल पाटील" : "Unique customer name"}
                    className="h-10"
                  />
                  {duplicateNameMatch && (
                    <div className="mt-1.5 rounded border border-rose-300 bg-rose-50 p-2 text-[11px] text-rose-800">
                      <div className="flex items-center gap-1 font-semibold">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {duplicateHasActiveLoan
                          ? lang === "mr"
                            ? "दुबार नोंद! या नावाचे सक्रिय कर्ज आधीच चालू आहे."
                            : "Duplicate! This customer already has an active loan."
                          : lang === "mr"
                          ? "हे नाव आधीच आहे (जुने कर्ज बंद आहे)."
                          : "Customer exists (previous loan is closed)."}
                      </div>
                      {!duplicateHasActiveLoan && (
                        <label className="mt-1.5 flex items-center gap-1.5 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={allowExistingClosed}
                            onChange={(e) => setAllowExistingClosed(e.target.checked)}
                          />
                          {lang === "mr"
                            ? "जुने कर्ज पूर्ण झाल्याने नवीन कर्ज टर्म जोडा"
                            : "Add new loan term for this closed customer"}
                        </label>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.loans.plan} ({lang === "mr" ? "किंवा खाली सानुकूल भरा" : "or custom below"})
                  </label>
                  <Select
                    value={selectedPlanId}
                    onChange={(e) => handlePlanSelect(e.target.value)}
                    className="h-10"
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
                  <div className="flex gap-1.5">
                    {[30, 45, 60].map((d) => (
                      <Button
                        key={d}
                        type="button"
                        size="sm"
                        variant={durationDays === String(d) ? "default" : "outline"}
                        onClick={() => handleDailyOrDurationChange(dailyAmount, String(d))}
                        className="h-10 px-2.5"
                      >
                        {d}d
                      </Button>
                    ))}
                    <Input
                      type="number"
                      min="1"
                      required
                      value={durationDays}
                      onChange={(e) => handleDailyOrDurationChange(dailyAmount, e.target.value)}
                      className="h-10 w-20"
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
                    value={principalAmount}
                    onChange={(e) => setPrincipalAmount(e.target.value)}
                    placeholder="e.g. 40000"
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.loans.dailyInstallment} (₹) *</label>
                  <Input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={dailyAmount}
                    onChange={(e) => handleDailyOrDurationChange(e.target.value, durationDays)}
                    placeholder="e.g. 1000"
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.loans.totalContractualRepayment} (₹) *</label>
                  <Input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={totalReceivable}
                    onChange={(e) => setTotalReceivable(e.target.value)}
                    placeholder="Auto: Daily × Days"
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {lang === "mr" ? "कर्ज दिलेला दिनांक (आज)" : "Loan Given Date"} *
                  </label>
                  <Input
                    type="date"
                    required
                    value={disbursedDate}
                    onChange={(e) => {
                      const d = e.target.value;
                      setDisbursedDate(d);
                      if (d) setStartDate(getCollectionStartFromDisbursedDate(d));
                    }}
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-primary">
                    {lang === "mr" ? "दैनिक वसुली सुरुवात दिनांक (उद्यापासून)" : "Daily Collection Start Date"} *
                  </label>
                  <Input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-10 border-primary/50"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.customers.historicalDataLabel}</label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={historicalReceived}
                    onChange={(e) => setHistoricalReceived(e.target.value)}
                    placeholder="0"
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.customers.mobileNumber} ({lang === "mr" ? "ऐच्छिक" : "Optional"})
                  </label>
                  <Input
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="9876543210"
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.customers.address} ({lang === "mr" ? "ऐच्छिक" : "Optional"})
                  </label>
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">{t.common.notes}</label>
                  <Input value={notes} onChange={(e) => setNotes(e.target.value)} className="h-10" />
                </div>

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={markPaidFromStart}
                      onChange={(e) => setMarkPaidFromStart(e.target.checked)}
                    />
                    {lang === "mr"
                      ? "कर्ज सुरुवातीच्या तारखेपासून आजपर्यंतचे दैनिक हप्ते जमा (Paid) म्हणून नोंदवा"
                      : "Mark daily payments as paid from loan start date till today"}
                  </label>
                </div>

                <div className="sm:col-span-2 lg:col-span-3 flex gap-2 pt-2">
                  <Button type="submit" disabled={submitting || duplicateHasActiveLoan} className="h-10">
                    {submitting ? t.common.loading : t.common.save}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCreate(false)}
                    className="h-10"
                  >
                    {t.common.cancel}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Search & Status Filter */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`${t.common.search}: ${t.customers.fullName}, ${t.loans.loanId}, ${t.customers.mobileNumber}`}
              className="h-10 pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {["ALL", "ACTIVE", "COMPLETED", "PRECLOSED"].map((s) => (
              <Button
                key={s}
                size="sm"
                variant={statusFilter === s ? "default" : "outline"}
                onClick={() => setStatusFilter(s)}
                className="h-9"
              >
                {s === "ALL" ? (lang === "mr" ? "सर्व" : "All") : t.statuses[s as keyof typeof t.statuses]}
              </Button>
            ))}
          </div>
        </div>

        {/* Mobile Card View */}
        <div className="grid gap-3 lg:hidden">
          {loading ? (
            <p className="text-sm text-slate-500">{t.common.loading}</p>
          ) : rows.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-sm text-slate-500">{t.common.noData}</CardContent>
            </Card>
          ) : (
            rows.map(({ customer: c, primaryLoan, loansCount }) => {
              const recon = primaryLoan ? calculateLoanReconciliation(primaryLoan, todayIST) : null;
              return (
              <Card
                key={c.id}
                onClick={() => openCustomerInLoans(c.id, primaryLoan?.id)}
                className={`cursor-pointer transition active:scale-[0.99] hover:border-primary ${
                  recon?.isMismatch ? "border-rose-300 bg-rose-50/40" : ""
                }`}
              >
                <CardContent className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-base font-bold text-slate-900">{c.full_name}</p>
                      <p className="font-mono text-xs text-slate-500">
                        {c.customer_code} {primaryLoan ? `• ${primaryLoan.loan_code} (T${primaryLoan.term_number ?? 1})` : ""}
                        {loansCount > 1 ? ` • ${loansCount} terms` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {isAdmin && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => openUserDialog(c, e, "edit", primaryLoan?.id)}
                            className="h-7 px-2 text-xs"
                            title={lang === "mr" ? "संपूर्ण संपादन" : "Edit User & Loan"}
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                          {loansCount === 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => openUserDialog(c, e, "delete", null)}
                              className="h-7 px-2 text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
                              title={lang === "mr" ? "ग्राहक हटवा" : "Delete Untagged User"}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          )}
                        </>
                      )}
                      {primaryLoan && <StatusBadge status={primaryLoan.status} />}
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </div>
                  {recon?.isMismatch && (
                    <div className="flex items-center gap-1 rounded bg-rose-100 px-2 py-1 text-[11px] font-semibold text-rose-800">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {recon.daysCompleted}d × {formatINR(primaryLoan!.daily_installment)} ={" "}
                        {formatINR(recon.expectedByDaysRupees)} ≠ {formatINR(primaryLoan!.total_actual_received)}
                      </span>
                    </div>
                  )}
                  {primaryLoan ? (
                    <>
                      <div className="flex justify-between text-xs text-slate-600">
                        <span>
                          {t.loans.startDate}: <strong>{formatDateDDMMYYYY(primaryLoan.start_date)}</strong>
                        </span>
                        <span>
                          {t.loans.expectedEndDate}: <strong>{formatDateDDMMYYYY(primaryLoan.expected_end_date)}</strong>
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-2.5 text-xs sm:grid-cols-4">
                        <div>
                          <span className="text-slate-500">{t.loans.originalPrincipal}</span>
                          <p className="font-bold">{formatINR(primaryLoan.principal_amount)}</p>
                        </div>
                        <div>
                          <span className="text-slate-500">{t.loans.totalContractualRepayment}</span>
                          <p className="font-bold">{formatINR(primaryLoan.total_contractual_repayment)}</p>
                        </div>
                        <div>
                          <span className="text-slate-500">{t.loans.totalActualReceived}</span>
                          <p className="font-bold text-emerald-700">{formatINR(primaryLoan.total_actual_received)}</p>
                        </div>
                        <div>
                          <span className="text-slate-500">{t.loans.remainingContractualRepayment}</span>
                          <p className="font-bold text-amber-800">{formatINR(primaryLoan.remaining_contractual_repayment)}</p>
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-slate-400">{lang === "mr" ? "कर्ज नाही" : "No loans yet"}</p>
                  )}
                </CardContent>
              </Card>
              );
            })
          )}
        </div>

        {/* Desktop Table View (Clickable rows -> opens customer's daily collection in Loans menu) */}
        <Card className="hidden lg:block">
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3">{t.customers.fullName}</th>
                  <th className="px-3 py-3">{t.loans.originalPrincipal}</th>
                  <th className="px-3 py-3">{lang === "mr" ? "दैनिक वसुली सुरू" : "Collection Start"}</th>
                  <th className="px-3 py-3">{t.loans.expectedEndDate}</th>
                  <th className="px-3 py-3">{t.loans.dailyInstallment}</th>
                  <th className="px-3 py-3">{t.loans.totalContractualRepayment}</th>
                  <th className="px-3 py-3">{t.loans.totalActualReceived}</th>
                  <th className="px-3 py-3">{t.loans.remainingContractualRepayment}</th>
                  <th className="px-3 py-3">{t.common.status}</th>
                  {isAdmin && <th className="px-3 py-3">{t.common.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={isAdmin ? 10 : 9} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 10 : 9} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  rows.map(({ customer: c, primaryLoan, loansCount }) => {
                    const recon = primaryLoan ? calculateLoanReconciliation(primaryLoan, todayIST) : null;
                    return (
                    <tr
                      key={c.id}
                      onClick={() => openCustomerInLoans(c.id, primaryLoan?.id)}
                      className={`cursor-pointer transition-colors ${
                        recon?.isMismatch ? "bg-rose-50/60 hover:bg-rose-100/60" : "hover:bg-sky-50/70"
                      }`}
                    >
                      <td className="px-3 py-3">
                        <p className="text-sm font-bold text-slate-900">{c.full_name}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {c.customer_code}
                          {primaryLoan ? ` • ${primaryLoan.loan_code} (T${primaryLoan.term_number ?? 1})` : ""}
                          {loansCount > 1 ? ` • ${loansCount} terms` : ""}
                        </p>
                        {recon?.isMismatch && (
                          <span className="mt-0.5 inline-block rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                            {recon.daysCompleted}d×{formatINR(primaryLoan!.daily_installment)}≠{formatINR(primaryLoan!.total_actual_received)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-semibold">
                        {primaryLoan ? formatINR(primaryLoan.principal_amount) : "-"}
                      </td>
                      <td className="px-3 py-3">
                        {primaryLoan ? (
                          <div>
                            <p className="font-semibold text-slate-800">{formatDateDDMMYYYY(primaryLoan.start_date)}</p>
                            <p className="text-[10px] text-slate-500">
                              {lang === "mr" ? "दिले:" : "Given:"} {formatDateDDMMYYYY(getLoanDisbursedDate(primaryLoan.start_date))}
                            </p>
                          </div>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {primaryLoan ? formatDateDDMMYYYY(primaryLoan.expected_end_date) : "-"}
                      </td>
                      <td className="px-3 py-3">
                        {primaryLoan
                          ? `${formatINR(primaryLoan.daily_installment)} × ${primaryLoan.duration_days}d`
                          : "-"}
                      </td>
                      <td className="px-3 py-3 font-semibold">
                        {primaryLoan ? formatINR(primaryLoan.total_contractual_repayment) : "-"}
                      </td>
                      <td className="px-3 py-3 font-bold text-emerald-700">
                        {primaryLoan ? formatINR(primaryLoan.total_actual_received) : "-"}
                      </td>
                      <td className="px-3 py-3 font-bold text-amber-800">
                        {primaryLoan ? formatINR(primaryLoan.remaining_contractual_repayment) : "-"}
                      </td>
                      <td className="px-3 py-3">
                        {primaryLoan ? <StatusBadge status={primaryLoan.status} /> : "-"}
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => openUserDialog(c, e, "edit", primaryLoan?.id)}
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <Pencil className="h-3 w-3" />
                              {t.common.edit}
                            </Button>
                            {(!primaryLoan || primaryLoan.status !== "ACTIVE") && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={(e) => openUserDialog(c, e, "new_loan", primaryLoan?.id)}
                                className="h-7 px-2 text-xs text-primary"
                                title={t.customers.newLoan}
                              >
                                <PlusCircle className="h-3 w-3" />
                              </Button>
                            )}
                            {loansCount === 0 && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={(e) => openUserDialog(c, e, "delete", null)}
                                className="h-7 px-2 text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
                                title={lang === "mr" ? "ग्राहक हटवा" : "Delete Untagged User"}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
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

      {dialogCustomerId && (
        <UserManagementDialog
          customerId={dialogCustomerId}
          initialLoanId={dialogLoanId}
          initialTab={dialogTab}
          onClose={() => setDialogCustomerId(null)}
          onSuccess={(msg) => {
            setDialogCustomerId(null);
            if (msg) setFeedback({ type: "ok", text: msg });
            loadData();
          }}
        />
      )}
    </AppShell>
  );
}

export default function CustomersPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm">Loading...</div>}>
      <CustomersInner />
    </Suspense>
  );
}

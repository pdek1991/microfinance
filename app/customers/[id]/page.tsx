"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { Customer, Loan, LoanPlan } from "@/types/database";
import { AlertTriangle, BookOpen, Pencil, PlusCircle } from "lucide-react";

export default function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { lang, t } = useLanguage();
  const { profile } = useAuth();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [principalAmount, setPrincipalAmount] = useState("");
  const [dailyAmount, setDailyAmount] = useState("");
  const [durationDays, setDurationDays] = useState("45");
  const [totalRepayment, setTotalRepayment] = useState("");
  const [startDate, setStartDate] = useState(getTodayIST());
  const [historicalReceived, setHistoricalReceived] = useState("0");
  const [markPaidFromStart, setMarkPaidFromStart] = useState(true);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showEditCust, setShowEditCust] = useState(false);
  const [editName, setEditName] = useState("");
  const [editMobile, setEditMobile] = useState("");
  const [editAddress, setEditAddress] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [custRes, plansRes] = await Promise.all([
        fetch(`/api/customers/${id}`),
        fetch("/api/loan-plans"),
      ]);
      if (custRes.ok) {
        const cData = await custRes.json();
        setCustomer(cData.customer);
        setLoans(cData.loans ?? []);
        if (cData.customer) {
          setEditName(cData.customer.full_name ?? "");
          setEditMobile(cData.customer.mobile_number ?? "");
          setEditAddress(cData.customer.address ?? "");
        }
      }
      if (plansRes.ok) {
        const pData = await plansRes.json();
        const activePlans = (pData.plans ?? []).filter((p: LoanPlan) => p.is_active);
        setPlans(activePlans);
        if (activePlans[0] && !selectedPlanId) {
          const p = activePlans[0];
          setSelectedPlanId(p.id);
          setDurationDays(String(p.duration_days));
          setDailyAmount(String(p.daily_installment));
          setTotalRepayment(String(p.total_contractual_repayment));
          if (Number(p.principal_amount) > 0) setPrincipalAmount(String(p.principal_amount));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [id, selectedPlanId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeLoan = loans.find((l) => l.status === "ACTIVE");
  const isAdmin = profile?.role === "ADMIN";

  const handlePlanChange = (pid: string) => {
    setSelectedPlanId(pid);
    const p = plans.find((x) => x.id === pid);
    if (p) {
      setDurationDays(String(p.duration_days));
      setDailyAmount(String(p.daily_installment));
      setTotalRepayment(String(p.total_contractual_repayment));
      if (Number(p.principal_amount) > 0) setPrincipalAmount(String(p.principal_amount));
    }
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const selectedPlan = plans.find((p) => p.id === selectedPlanId);
    const res = await fetch("/api/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: id,
        plan_id: selectedPlanId || null,
        plan_name: selectedPlan?.name || `${durationDays} Days Plan`,
        principal_amount: Number(principalAmount),
        daily_installment: Number(dailyAmount),
        duration_days: Number.parseInt(durationDays, 10),
        total_repayment: totalRepayment
          ? Number(totalRepayment)
          : Number(dailyAmount) * Number.parseInt(durationDays, 10),
        start_date: startDate,
        historical_received: Number(historicalReceived || 0),
        mark_paid_from_start: markPaidFromStart,
        notes: notes || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setMessage({
      type: "ok",
      text:
        lang === "mr"
          ? `नवीन कर्ज ${data.loan.loan_code} (Term #${data.loan.term_number}) तयार झाले.`
          : `New loan ${data.loan.loan_code} (Term #${data.loan.term_number}) created.`,
    });
    setNotes("");
    loadData();
  };

  const handleSaveCustomerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await fetch(`/api/customers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: editName.trim(),
        mobile_number: editMobile.trim(),
        address: editAddress.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setShowEditCust(false);
    setMessage({ type: "ok", text: lang === "mr" ? "ग्राहक माहिती जतन झाली." : "Customer updated." });
    loadData();
  };

  return (
    <AppShell>
      {loading || !customer ? (
        <p className="text-sm text-slate-500">{t.common.loading}</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold text-primary">{customer.customer_code}</p>
              <h1 className="text-2xl font-bold text-slate-900">{customer.full_name}</h1>
              {(customer.mobile_number || customer.address) && (
                <p className="text-sm text-slate-600">
                  {[customer.mobile_number, customer.address].filter(Boolean).join(" • ")}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {isAdmin && (
                <Button size="sm" variant="outline" onClick={() => setShowEditCust(!showEditCust)} className="gap-1.5">
                  <Pencil className="h-3.5 w-3.5" />
                  {t.common.edit}
                </Button>
              )}
              <StatusBadge status={customer.status} />
            </div>
          </div>

          {isAdmin && showEditCust && (
            <Card className="border-sky-300 bg-sky-50/30">
              <CardContent className="p-4">
                <form onSubmit={handleSaveCustomerEdit} className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium">{t.customers.fullName} *</label>
                    <Input required value={editName} onChange={(e) => setEditName(e.target.value)} className="bg-white" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">{t.customers.mobileNumber}</label>
                    <Input value={editMobile} onChange={(e) => setEditMobile(e.target.value)} className="bg-white" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">{t.customers.address}</label>
                    <Input value={editAddress} onChange={(e) => setEditAddress(e.target.value)} className="bg-white" />
                  </div>
                  <div className="sm:col-span-3 flex gap-2">
                    <Button type="submit" size="sm">{t.common.save}</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setShowEditCust(false)}>
                      {t.common.cancel}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {message && (
            <div
              className={`rounded-md border px-4 py-3 text-sm ${
                message.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {message.text}
            </div>
          )}

          {isAdmin && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <PlusCircle className="h-4 w-4 text-primary" />
                  {t.customers.newLoan}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {activeLoan ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                      <div>
                        <p className="font-semibold">{t.customers.activeLoanBlock}</p>
                        <p className="mt-1 text-xs">
                          {t.loans.loanId}: <strong>{activeLoan.loan_code}</strong> |{" "}
                          {t.loans.remainingContractualRepayment}:{" "}
                          <strong>{formatINR(activeLoan.remaining_contractual_repayment)}</strong>
                        </p>
                      </div>
                    </div>
                    <Link href={`/loans?customerId=${customer.id}&loanId=${activeLoan.id}`}>
                      <Button size="sm">{t.common.viewLedger}</Button>
                    </Link>
                  </div>
                ) : (
                  <form onSubmit={handleCreateLoan} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.plan}</label>
                      <Select value={selectedPlanId} onChange={(e) => handlePlanChange(e.target.value)}>
                        <option value="">-- Custom --</option>
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.plan_uid} — {p.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.originalPrincipal} (₹) *</label>
                      <Input
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        value={principalAmount}
                        onChange={(e) => setPrincipalAmount(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.dailyInstallment} (₹) *</label>
                      <Input
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        value={dailyAmount}
                        onChange={(e) => setDailyAmount(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.durationDays} *</label>
                      <Input
                        type="number"
                        min="1"
                        required
                        value={durationDays}
                        onChange={(e) => setDurationDays(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.loans.startDate} *</label>
                      <Input
                        type="date"
                        required
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">{t.customers.historicalDataLabel}</label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={historicalReceived}
                        onChange={(e) => setHistoricalReceived(e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3 space-y-2">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={markPaidFromStart}
                          onChange={(e) => setMarkPaidFromStart(e.target.checked)}
                        />
                        {lang === "mr"
                          ? "सुरुवातीच्या तारखेपासून आजपर्यंतचे हप्ते जमा नोंदवा"
                          : "Mark daily payments paid from start date till today"}
                      </label>
                      <Button type="submit">{t.loans.createLoan}</Button>
                    </div>
                  </form>
                )}
              </CardContent>
            </Card>
          )}

          {/* Loan Terms History */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t.customers.loanHistory}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">{t.loans.selectTerm}</th>
                    <th className="px-4 py-3">{t.loans.loanId}</th>
                    <th className="px-4 py-3">{t.loans.startDate}</th>
                    <th className="px-4 py-3">{t.loans.expectedEndDate}</th>
                    <th className="px-4 py-3">{t.loans.originalPrincipal}</th>
                    <th className="px-4 py-3">{t.loans.totalContractualRepayment}</th>
                    <th className="px-4 py-3">{t.loans.totalActualReceived}</th>
                    <th className="px-4 py-3">{t.loans.remainingContractualRepayment}</th>
                    <th className="px-4 py-3">{t.common.status}</th>
                    <th className="px-4 py-3">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {loans.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    loans.map((loan) => (
                      <tr key={loan.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold">Term #{loan.term_number ?? 1}</td>
                        <td className="px-4 py-3 font-mono font-semibold text-primary">{loan.loan_code}</td>
                        <td className="px-4 py-3">{formatDateDDMMYYYY(loan.start_date)}</td>
                        <td className="px-4 py-3">{formatDateDDMMYYYY(loan.expected_end_date)}</td>
                        <td className="px-4 py-3 font-medium">{formatINR(loan.principal_amount)}</td>
                        <td className="px-4 py-3">{formatINR(loan.total_contractual_repayment)}</td>
                        <td className="px-4 py-3 font-medium text-emerald-700">
                          {formatINR(loan.total_actual_received)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-amber-800">
                          {formatINR(loan.remaining_contractual_repayment)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={loan.status} />
                        </td>
                        <td className="px-4 py-3">
                          <Link href={`/loans?customerId=${customer.id}&loanId=${loan.id}`}>
                            <Button size="sm" variant="outline" className="gap-1">
                              <BookOpen className="h-3.5 w-3.5" />
                              {t.common.viewLedger}
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

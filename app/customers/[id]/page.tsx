"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { Customer, Loan, LoanPlan } from "@/types/database";
import { AlertTriangle, BookOpen, PlusCircle } from "lucide-react";

export default function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { lang, t } = useLanguage();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [startDate, setStartDate] = useState(getTodayIST());
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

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
      }
      if (plansRes.ok) {
        const pData = await plansRes.json();
        const activePlans = (pData.plans ?? []).filter((p: LoanPlan) => p.is_active);
        setPlans(activePlans);
        if (activePlans[0] && !selectedPlanId) setSelectedPlanId(activePlans[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [id, selectedPlanId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeLoan = loans.find((l) => l.status === "ACTIVE");

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: id,
        plan_id: selectedPlanId,
        start_date: startDate,
        notes: notes || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setMessage({
      type: "ok",
      text:
        lang === "mr"
          ? `नवीन कर्ज ${data.loan.loan_code} आणि दैनिक वेळापत्रक तयार झाले.`
          : `New loan ${data.loan.loan_code} and daily schedules created.`,
    });
    setNotes("");
    loadData();
  };

  return (
    <AppShell>
      {loading || !customer ? (
        <p className="text-sm text-slate-500">{t.common.loading}</p>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-mono text-xs font-semibold text-primary">{customer.customer_code}</p>
              <h1 className="text-2xl font-bold text-slate-900">{customer.full_name}</h1>
              <p className="text-sm text-slate-600">
                {customer.mobile_number} • {customer.address}
              </p>
            </div>
            <StatusBadge status={customer.status} />
          </div>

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

          {/* Create New Loan Card (Strict One-Active-Loan Enforcement) */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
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
                  <Link href={`/loans/${activeLoan.id}/ledger`}>
                    <Button size="sm">{t.common.viewLedger}</Button>
                  </Link>
                </div>
              ) : (
                <form onSubmit={handleCreateLoan} className="grid gap-4 md:grid-cols-4">
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-medium">{t.loans.plan}</label>
                    <Select
                      value={selectedPlanId}
                      onChange={(e) => setSelectedPlanId(e.target.value)}
                      required
                    >
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {lang === "mr" ? p.name_mr : p.name} ({formatINR(p.total_contractual_repayment)})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">{t.loans.startDate}</label>
                    <Input
                      type="date"
                      required
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">{t.common.notes}</label>
                    <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </div>
                  <div className="md:col-span-4">
                    <Button type="submit">{t.loans.createLoan}</Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          {/* Complete Loan History */}
          <Card>
            <CardHeader>
              <CardTitle>{t.customers.loanHistory}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">{t.loans.loanId}</th>
                    <th className="px-4 py-3">{t.loans.plan}</th>
                    <th className="px-4 py-3">{t.loans.startDate}</th>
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
                      <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    loans.map((loan) => (
                      <tr key={loan.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-primary">
                          {loan.loan_code}
                        </td>
                        <td className="px-4 py-3 text-xs">{loan.plan_name_snapshot}</td>
                        <td className="px-4 py-3 text-xs">{formatDateDDMMYYYY(loan.start_date)}</td>
                        <td className="px-4 py-3 font-medium">{formatINR(loan.principal_amount)}</td>
                        <td className="px-4 py-3">{formatINR(loan.total_contractual_repayment)}</td>
                        <td className="px-4 py-3 text-emerald-700 font-medium">
                          {formatINR(loan.total_actual_received)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-amber-800">
                          {formatINR(loan.remaining_contractual_repayment)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={loan.status} />
                        </td>
                        <td className="px-4 py-3">
                          <Link href={`/loans/${loan.id}/ledger`}>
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

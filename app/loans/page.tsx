"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { Loan } from "@/types/database";
import { BookOpen, Search, Layers } from "lucide-react";

export default function LoansPage() {
  const { lang, t } = useLanguage();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);

  const loadLoans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/loans?status=${encodeURIComponent(statusFilter)}&q=${encodeURIComponent(q)}`
      );
      if (res.ok) {
        const data = await res.json();
        setLoans(data.loans ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, q]);

  useEffect(() => {
    loadLoans();
  }, [loadLoans]);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.loans.title}</h1>
            <p className="text-xs text-amber-800">{t.loans.principalRuleNote}</p>
          </div>
          <Link href="/loans/plans">
            <Button variant="outline" className="gap-1.5">
              <Layers className="h-4 w-4" />
              {t.loans.plansTitle}
            </Button>
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`${t.common.search}: LN-0001 / CUST-0001 / ${t.customers.fullName}`}
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {["ALL", "ACTIVE", "COMPLETED", "PRECLOSED", "CANCELLED"].map((s) => (
              <Button
                key={s}
                size="sm"
                variant={statusFilter === s ? "default" : "outline"}
                onClick={() => setStatusFilter(s)}
              >
                {s === "ALL" ? (lang === "mr" ? "सर्व" : "All") : t.statuses[s as keyof typeof t.statuses]}
              </Button>
            ))}
          </div>
        </div>

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">{t.loans.loanId}</th>
                  <th className="px-4 py-3">{t.customers.fullName}</th>
                  <th className="px-4 py-3">{t.loans.startDate}</th>
                  <th className="px-4 py-3">{t.loans.originalPrincipal}</th>
                  <th className="px-4 py-3">{t.loans.dailyInstallment}</th>
                  <th className="px-4 py-3">{t.loans.totalContractualRepayment}</th>
                  <th className="px-4 py-3">{t.loans.totalActualReceived}</th>
                  <th className="px-4 py-3">{t.loans.remainingContractualRepayment}</th>
                  <th className="px-4 py-3">{t.common.status}</th>
                  <th className="px-4 py-3">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : loans.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  loans.map((loan) => {
                    const cust = Array.isArray(loan.customers) ? loan.customers[0] : loan.customers;
                    return (
                      <tr key={loan.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-primary">
                          {loan.loan_code}
                        </td>
                        <td className="px-4 py-3">
                          <Link href={`/customers/${loan.customer_id}`} className="font-medium hover:underline">
                            {cust?.full_name ?? "-"}
                          </Link>
                          <div className="font-mono text-[11px] text-slate-500">
                            {cust?.customer_code}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">{formatDateDDMMYYYY(loan.start_date)}</td>
                        <td className="px-4 py-3 font-medium">{formatINR(loan.principal_amount)}</td>
                        <td className="px-4 py-3 text-xs">
                          {formatINR(loan.daily_installment)} × {loan.duration_days}
                        </td>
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
                          <Link href={`/loans/${loan.id}/ledger`}>
                            <Button size="sm" className="gap-1">
                              <BookOpen className="h-3.5 w-3.5" />
                              {t.common.viewLedger}
                            </Button>
                          </Link>
                        </td>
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

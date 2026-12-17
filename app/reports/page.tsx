"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { getTodayIST } from "@/lib/calculations/date";
import type { Loan } from "@/types/database";
import { FileDown, FileSpreadsheet, Users, User } from "lucide-react";

export default function ReportsPage() {
  const { lang, t } = useLanguage();
  const today = getTodayIST();
  const [scope, setScope] = useState<"all" | "user">("all");
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [reportType, setReportType] = useState("daily_collections");
  const [loans, setLoans] = useState<Loan[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState("");
  const [userSearch, setUserSearch] = useState("");

  useEffect(() => {
    fetch("/api/loans")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.loans) {
          setLoans(data.loans);
          if (data.loans[0]) setSelectedLoanId(data.loans[0].id);
        }
      });
  }, []);

  const filteredLoans = loans.filter((l) => {
    if (!userSearch.trim()) return true;
    const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
    const q = userSearch.toLowerCase();
    return (
      l.loan_code.toLowerCase().includes(q) ||
      (cust?.full_name ?? "").toLowerCase().includes(q) ||
      (cust?.customer_code ?? "").toLowerCase().includes(q)
    );
  });

  const selectedLoan = loans.find((l) => l.id === selectedLoanId);

  const reportTypes = [
    ...(scope === "user"
      ? [{ value: "customer_ledger", label: t.reports.customerLedger }]
      : []),
    { value: "daily_collections", label: t.reports.dailyCollections },
    { value: "monthly_collections", label: t.reports.monthlyCollections },
    { value: "customer_wise", label: t.reports.customerWise },
    { value: "missed_collections", label: t.reports.missedCollections },
    { value: "outstanding_repayment", label: t.reports.outstandingRepayment },
    { value: "principal_disbursement", label: t.reports.principalDisbursement },
    { value: "preclosure_renewal", label: t.reports.preclosureRenewal },
  ];

  const activeReportType =
    scope === "all" && reportType === "customer_ledger" ? "daily_collections" : reportType;

  const queryParams = new URLSearchParams({
    type: activeReportType,
    scope,
    from,
    to,
    lang,
  });

  if (scope === "user" && selectedLoan) {
    queryParams.set("loanId", selectedLoan.id);
    queryParams.set("customerId", selectedLoan.customer_id);
  }

  return (
    <AppShell>
      <div className="space-y-5 max-w-3xl">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.reports.title}</h1>
          <p className="text-xs text-slate-500 sm:text-sm">{t.reports.subtitle}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {lang === "mr" ? "अहवाल तयार करा व डाउनलोड करा" : "Generate & Download Report"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Scope Toggle: All Users vs Particular User */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                {lang === "mr" ? "अहवाल कोणासाठी?" : "Report Scope"}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={scope === "all" ? "default" : "outline"}
                  onClick={() => {
                    setScope("all");
                    if (reportType === "customer_ledger") setReportType("daily_collections");
                  }}
                  className="h-11 gap-2"
                >
                  <Users className="h-4 w-4" />
                  {t.reports.allUsersScope}
                </Button>
                <Button
                  type="button"
                  variant={scope === "user" ? "default" : "outline"}
                  onClick={() => {
                    setScope("user");
                    setReportType("customer_ledger");
                  }}
                  className="h-11 gap-2"
                >
                  <User className="h-4 w-4" />
                  {t.reports.particularUserScope}
                </Button>
              </div>
            </div>

            {/* Particular User Selector */}
            {scope === "user" && (
              <div className="space-y-2 rounded-lg border bg-slate-50 p-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {t.customers.fullName} / {t.loans.loanId}
                </label>
                <Input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={`${t.common.search}...`}
                  className="h-9 bg-white"
                />
                <Select
                  value={selectedLoanId}
                  onChange={(e) => setSelectedLoanId(e.target.value)}
                  className="h-10 bg-white"
                >
                  {filteredLoans.map((l) => {
                    const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
                    return (
                      <option key={l.id} value={l.id}>
                        {cust?.full_name} — {l.loan_code} (Term #{l.term_number ?? 1}, {l.status})
                      </option>
                    );
                  })}
                </Select>
              </div>
            )}

            {/* Report Type */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                {t.reports.selectReportType}
              </label>
              <Select
                value={activeReportType}
                onChange={(e) => setReportType(e.target.value)}
                className="h-10"
              >
                {reportTypes.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </div>

            {/* Date Range */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {t.common.from}
                </label>
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="h-10"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {t.common.to}
                </label>
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="h-10"
                />
              </div>
            </div>

            {/* Download Actions */}
            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <a
                href={`/api/reports/pdf?${queryParams.toString()}`}
                className="flex-1"
              >
                <Button className="h-11 w-full gap-2 text-sm font-semibold">
                  <FileDown className="h-4 w-4" />
                  {t.common.downloadPdf} (A4)
                </Button>
              </a>
              <a
                href={`/api/reports/csv?${queryParams.toString()}`}
                className="flex-1"
              >
                <Button variant="outline" className="h-11 w-full gap-2 text-sm font-semibold">
                  <FileSpreadsheet className="h-4 w-4" />
                  {t.common.exportCsv}
                </Button>
              </a>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

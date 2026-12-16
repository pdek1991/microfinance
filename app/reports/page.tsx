"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { getTodayIST } from "@/lib/calculations/date";
import type { Loan } from "@/types/database";
import { FileDown, FileSpreadsheet } from "lucide-react";

export default function ReportsPage() {
  const { lang, t } = useLanguage();
  const today = getTodayIST();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [reportType, setReportType] = useState("daily_collections");
  const [loans, setLoans] = useState<Loan[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState("");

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

  const businessReportTypes = [
    { value: "daily_collections", label: t.reports.dailyCollections },
    { value: "monthly_collections", label: t.reports.monthlyCollections },
    { value: "customer_wise", label: t.reports.customerWise },
    { value: "active_completed_loans", label: t.reports.activeCompletedLoans },
    { value: "missed_collections", label: t.reports.missedCollections },
    { value: "outstanding_repayment", label: t.reports.outstandingRepayment },
    { value: "principal_disbursement", label: t.reports.principalDisbursement },
    { value: "preclosure_renewal", label: t.reports.preclosureRenewal },
  ];

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.reports.title}</h1>
          <p className="text-sm text-slate-500">{t.reports.subtitle}</p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {/* Individual Customer PDF */}
          <Card>
            <CardHeader>
              <CardTitle>{t.reports.customerPdf}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium">{t.loans.loanId}</label>
                <Select
                  value={selectedLoanId}
                  onChange={(e) => setSelectedLoanId(e.target.value)}
                >
                  {loans.map((l) => {
                    const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
                    return (
                      <option key={l.id} value={l.id}>
                        {l.loan_code} — {cust?.full_name} ({l.status})
                      </option>
                    );
                  })}
                </Select>
              </div>

              {selectedLoanId && (
                <div className="flex flex-wrap gap-2">
                  <a href={`/api/reports/pdf?type=customer_ledger&loanId=${selectedLoanId}&lang=${lang}`}>
                    <Button className="gap-1.5">
                      <FileDown className="h-4 w-4" />
                      {t.common.downloadPdf} (A4)
                    </Button>
                  </a>
                  <a href={`/api/reports/csv?type=customer_ledger&loanId=${selectedLoanId}`}>
                    <Button variant="outline" className="gap-1.5">
                      <FileSpreadsheet className="h-4 w-4" />
                      {t.common.exportCsv}
                    </Button>
                  </a>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Business Reports */}
          <Card>
            <CardHeader>
              <CardTitle>{t.reports.businessReports}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium">{t.reports.selectReportType}</label>
                <Select value={reportType} onChange={(e) => setReportType(e.target.value)}>
                  {businessReportTypes.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.from}</label>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.to}</label>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <a href={`/api/reports/pdf?type=${reportType}&from=${from}&to=${to}&lang=${lang}`}>
                  <Button className="gap-1.5">
                    <FileDown className="h-4 w-4" />
                    {t.common.downloadPdf} (A4)
                  </Button>
                </a>
                <a href={`/api/reports/csv?type=${reportType}&from=${from}&to=${to}`}>
                  <Button variant="outline" className="gap-1.5">
                    <FileSpreadsheet className="h-4 w-4" />
                    {t.common.exportCsv}
                  </Button>
                </a>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}

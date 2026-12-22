"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatDateDDMMYYYY } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { ReconciliationCategory, ReconciliationPreviewRow } from "@/app/api/reconciliation/route";
import { AlertTriangle, CheckCircle2, FileCheck2, Lock, RefreshCw } from "lucide-react";

interface ReconciliationResponse {
  todayIST: string;
  rows: ReconciliationPreviewRow[];
  summary: {
    totalCustomersReviewed: number;
    totalLoansReviewed: number;
    eligibleCount: number;
    manualReviewGt1DayCount: number;
    missingFromPdfCount: number;
    missingFromDbCount: number;
    ambiguousCount: number;
    alreadyCorrectCount: number;
    totalUnmappedPayments: number;
  };
  batchId?: string;
  finalReport?: {
    totalCustomersReviewed: number;
    totalLoansReviewed: number;
    totalDatesCorrected: number;
    totalManualReviewGt1Day: number;
    totalMissingFromPdf: number;
    totalMissingFromDb: number;
    totalAmbiguousMatches: number;
    totalAutoCompleted: number;
    totalRecordsRecalculated: number;
    totalAuditEntriesGenerated: number;
    totalUnmappedPayments: number;
    remainingErrors: Array<{ loanCode: string | null; error: string }>;
  };
}

export default function PdfReconciliationPage() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const isAdmin = profile?.role === "ADMIN";

  const [data, setData] = useState<ReconciliationResponse | null>(null);
  const [filter, setFilter] = useState<"ALL" | ReconciliationCategory>("ALL");
  const [loading, setLoading] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appliedReport, setAppliedReport] = useState<ReconciliationResponse["finalReport"] | null>(null);
  const [appliedBatchId, setAppliedBatchId] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/reconciliation");
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.message || "Failed to load reconciliation report");
        return;
      }
      setData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleApply = async () => {
    if (!confirmed) return;
    setApplying(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmed: true,
          reason: "PDF source-of-truth date reconciliation (<= 1 day difference only)",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? json.message_mr || json.message : json.message);
        return;
      }
      setData(json);
      setAppliedReport(json.finalReport ?? null);
      setAppliedBatchId(json.batchId ?? null);
      setConfirmed(false);
    } finally {
      setApplying(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!data) return [];
    if (filter === "ALL") return data.rows;
    return data.rows.filter((r) => r.category === filter);
  }, [data, filter]);

  const badgeForCategory = (cat: ReconciliationCategory) => {
    switch (cat) {
      case "DATE_CORRECTION_ELIGIBLE":
        return <span className="rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900">Eligible (≤1d)</span>;
      case "MANUAL_REVIEW_GT_1_DAY":
        return <span className="rounded bg-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-950">Protected (&gt;1d)</span>;
      case "MISSING_FROM_PDF":
        return <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-800">Missing in PDF</span>;
      case "MISSING_FROM_DB":
        return <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">Missing in DB</span>;
      case "AMBIGUOUS_MATCH":
        return <span className="rounded bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-900">Ambiguous</span>;
      case "ALREADY_CORRECT":
        return <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Matched</span>;
    }
  };

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="page-sticky-header flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 sm:text-2xl">
              <FileCheck2 className="h-5 w-5 text-primary" />
              {lang === "mr" ? "PDF तारीख जुळणी (Reconciliation)" : "PDF Date Reconciliation"}
            </h1>
            <p className="text-xs text-slate-500 sm:text-sm">
              {lang === "mr"
                ? "PDF मधील दिनांक = कर्ज दिलेला दिनांक; वसुली पुढच्या दिवसापासून सुरू. फक्त ≤ 1 दिवसाचा फरकच आपोआप सुधारला जातो."
                : "PDF date = Loan Disbursement Date; collection starts next day. Only ≤ 1 day mismatches are eligible for automatic correction; > 1 day mismatches stay protected."}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={loadReport} disabled={loading} className="gap-1.5">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            {t.common.reset}
          </Button>
        </div>

        {errorMsg && (
          <div className="rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {errorMsg}
          </div>
        )}

        {/* Final Applied Reconciliation Report */}
        {appliedReport && (
          <Card className="border-2 border-emerald-400 bg-emerald-50/50">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-emerald-950">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                {lang === "mr" ? "अंतिम जुळणी अहवाल (पूर्ण)" : "Final Reconciliation Report"}
                {appliedBatchId && <span className="font-mono text-xs font-normal text-emerald-800">({appliedBatchId})</span>}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
              <div className="rounded border bg-white p-2.5"><span className="text-slate-500">Customers Reviewed</span><p className="text-base font-bold">{appliedReport.totalCustomersReviewed}</p></div>
              <div className="rounded border bg-white p-2.5"><span className="text-slate-500">Dates Corrected (≤1d)</span><p className="text-base font-bold text-emerald-700">{appliedReport.totalDatesCorrected}</p></div>
              <div className="rounded border bg-white p-2.5"><span className="text-slate-500">Protected (&gt;1d)</span><p className="text-base font-bold text-amber-800">{appliedReport.totalManualReviewGt1Day}</p></div>
              <div className="rounded border bg-white p-2.5"><span className="text-slate-500">Recalculated / Auto-Closed</span><p className="text-base font-bold">{appliedReport.totalRecordsRecalculated} / {appliedReport.totalAutoCompleted}</p></div>
              <div className="rounded border bg-white p-2.5"><span className="text-slate-500">Audit Entries</span><p className="text-base font-bold text-primary">{appliedReport.totalAuditEntriesGenerated}</p></div>
              {appliedReport.remainingErrors.length > 0 && (
                <div className="col-span-full rounded border border-rose-300 bg-rose-50 p-2 text-rose-800">
                  Errors: {appliedReport.remainingErrors.map((e) => `${e.loanCode}: ${e.error}`).join("; ")}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {data && (
          <>
            {/* KPI Summary Strip */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <button onClick={() => setFilter("DATE_CORRECTION_ELIGIBLE")} className="rounded-lg border border-sky-300 bg-sky-50 p-2.5 text-left text-xs hover:border-sky-500">
                <p className="text-sky-800 font-semibold">Eligible (≤1d)</p>
                <p className="text-lg font-bold text-sky-950">{data.summary.eligibleCount}</p>
              </button>
              <button onClick={() => setFilter("MANUAL_REVIEW_GT_1_DAY")} className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-left text-xs hover:border-amber-500">
                <p className="text-amber-800 font-semibold">Manual Review (&gt;1d)</p>
                <p className="text-lg font-bold text-amber-950">{data.summary.manualReviewGt1DayCount}</p>
              </button>
              <button onClick={() => setFilter("ALREADY_CORRECT")} className="rounded-lg border border-emerald-300 bg-emerald-50 p-2.5 text-left text-xs hover:border-emerald-500">
                <p className="text-emerald-800 font-semibold">Already Correct</p>
                <p className="text-lg font-bold text-emerald-950">{data.summary.alreadyCorrectCount}</p>
              </button>
              <button onClick={() => setFilter("MISSING_FROM_PDF")} className="rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-left text-xs">
                <p className="text-slate-600 font-semibold">Missing in PDF</p>
                <p className="text-lg font-bold">{data.summary.missingFromPdfCount}</p>
              </button>
              <button onClick={() => setFilter("MISSING_FROM_DB")} className="rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-left text-xs">
                <p className="text-rose-800 font-semibold">Missing in DB</p>
                <p className="text-lg font-bold text-rose-900">{data.summary.missingFromDbCount}</p>
              </button>
              <button onClick={() => setFilter("ALL")} className="rounded-lg border bg-white p-2.5 text-left text-xs">
                <p className="text-slate-600 font-semibold">Show All Rows</p>
                <p className="text-lg font-bold">{data.rows.length}</p>
              </button>
            </div>

            {/* Confirmation Panel for Applying Eligible (<= 1 day) Corrections */}
            {isAdmin && data.summary.eligibleCount > 0 && (
              <Card className="border-2 border-primary/40 bg-sky-50/40">
                <CardContent className="space-y-3 p-4 text-xs">
                  <div className="flex items-start gap-2 text-slate-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="space-y-1">
                      <p className="font-bold text-sm">
                        {lang === "mr"
                          ? `${data.summary.eligibleCount} कर्जांच्या तारखा (≤ 1 दिवस फरक) सुधारण्यासाठी तयार आहेत`
                          : `${data.summary.eligibleCount} eligible loan(s) (≤ 1 day difference) ready for correction`}
                      </p>
                      <p className="text-slate-700">
                        {lang === "mr"
                          ? "अधिक 1 दिवसापेक्षा जास्त फरक असलेली कर्जे (उदा. Term #2 नूतनीकरण) पूर्णपणे सुरक्षित ठेवली जातील आणि त्यात कोणताही बदल होणार नाही. मूळ पेमेंट नोंदी जशाच्या तशा जतन राहतील."
                          : "Loans with > 1 day difference stay strictly untouched. Genuine payment history is preserved (no fictitious payments created or deleted)."}
                        {data.summary.totalUnmappedPayments > 0 && (
                          <strong className="ml-1 text-rose-800">
                            ({data.summary.totalUnmappedPayments} existing payment(s) fall before the shifted collection start date and will be flagged for review — NOT deleted.)
                          </strong>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      {lang === "mr"
                        ? "मी प्रीव्ह्यू तपासला असून फक्त ≤ 1 दिवसाचा फरक असलेल्या तारखा सुधारण्यास पुष्टी देतो."
                        : "I reviewed the preview and confirm applying ONLY ≤ 1 day eligible date corrections."}
                    </label>
                    <Button
                      size="sm"
                      disabled={!confirmed || applying}
                      onClick={handleApply}
                      className="gap-1.5"
                    >
                      <FileCheck2 className="h-4 w-4" />
                      {applying
                        ? t.common.loading
                        : lang === "mr"
                        ? `पात्र सुधारणा लागू करा (${data.summary.eligibleCount})`
                        : `Apply Eligible Corrections (${data.summary.eligibleCount})`}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {!isAdmin && (
              <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <Lock className="h-4 w-4" />
                <span>Read-only view. Only Admin can apply PDF date corrections.</span>
              </div>
            )}

            {/* Preview Table */}
            <Card>
              <CardContent className="overflow-x-auto max-h-[65vh] p-0">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr>
                      <th className="px-2.5 py-2.5">Status</th>
                      <th className="px-2.5 py-2.5">Customer / ID</th>
                      <th className="px-2.5 py-2.5">Loan ID</th>
                      <th className="px-2.5 py-2.5">PDF Given Date</th>
                      <th className="px-2.5 py-2.5">DB Given Date</th>
                      <th className="px-2.5 py-2.5">Diff</th>
                      <th className="px-2.5 py-2.5">Existing Start</th>
                      <th className="px-2.5 py-2.5">Correct Start</th>
                      <th className="px-2.5 py-2.5">Plan (Amt / Daily / Days)</th>
                      <th className="px-2.5 py-2.5">Received / Rem</th>
                      <th className="px-2.5 py-2.5">Action Proposed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((r) => (
                      <tr
                        key={r.key}
                        className={
                          r.category === "MANUAL_REVIEW_GT_1_DAY"
                            ? "!bg-amber-50/80"
                            : r.category === "DATE_CORRECTION_ELIGIBLE"
                            ? "!bg-sky-50/40"
                            : r.category === "MISSING_FROM_DB"
                            ? "!bg-rose-50/60"
                            : ""
                        }
                      >
                        <td className="px-2.5 py-2">{badgeForCategory(r.category)}</td>
                        <td className="px-2.5 py-2 font-bold text-slate-900 whitespace-nowrap">
                          {r.customerName}
                          {r.customerCode && (
                            <span className="block font-mono text-[10px] font-normal text-slate-500">
                              {r.customerCode}
                              {r.pdfName && r.pdfName !== r.customerName ? ` (PDF: ${r.pdfName})` : ""}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-primary whitespace-nowrap">
                          {r.loanCode ? (
                            <Link href={`/loans?customerId=${r.customerId}&loanId=${r.loanId}`} className="hover:underline">
                              {r.loanCode}
                            </Link>
                          ) : "-"}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{formatDateDDMMYYYY(r.pdfDisbursedDate)}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{formatDateDDMMYYYY(r.existingDisbursedDate)}</td>
                        <td className="px-2.5 py-2 font-bold whitespace-nowrap">
                          {r.dateDiffDays === null ? "-" : r.dateDiffDays === 0 ? "0d" : `${r.dateDiffDays > 0 ? "+" : ""}${r.dateDiffDays}d`}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{formatDateDDMMYYYY(r.existingCollectionStartDate)}</td>
                        <td className="px-2.5 py-2 font-bold text-primary whitespace-nowrap">{formatDateDDMMYYYY(r.correctCollectionStartDate)}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {r.totalLoanAmount ? `${formatINR(r.totalLoanAmount)} / ${formatINR(r.dailyInstallment ?? 0)} × ${r.durationDays}d` : "-"}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {r.amountReceived !== null ? (
                            <>
                              <span className="font-semibold text-emerald-700">{formatINR(r.amountReceived)}</span>
                              {" / "}
                              <span className="font-semibold text-amber-800">{formatINR(r.remainingAmount ?? 0)}</span>
                            </>
                          ) : "-"}
                          {r.unmappedPaymentsCount > 0 && (
                            <span className="block text-[10px] font-bold text-rose-700">
                              ⚠ {r.unmappedPaymentsCount} pre-start txn ({formatINR(r.unmappedPaymentsAmount)})
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-[11px] max-w-[260px]">
                          {r.actionProposed}
                          {r.category === "MANUAL_REVIEW_GT_1_DAY" && r.customerId && (
                            <Link
                              href={`/customers/${r.customerId}`}
                              className="ml-1 font-semibold text-primary hover:underline"
                            >
                              Open →
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}

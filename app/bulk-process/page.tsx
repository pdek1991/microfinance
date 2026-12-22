"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatDateDDMMYYYY } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import { SAMPLE_BULK_CSV } from "@/lib/bulk/csv-parser";
import type { EnrichedBulkPreviewRow } from "@/app/api/bulk-process/route";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  RotateCcw,
  Upload,
} from "lucide-react";

interface PreviewResponse {
  todayIST: string;
  headerError: string | null;
  hasErrors: boolean;
  rows: EnrichedBulkPreviewRow[];
  summary: {
    totalRows: number;
    newCount: number;
    existingClosedCount: number;
    duplicateActiveCount: number;
    uncertainCount?: number;
    errorCount: number;
    backDatedCount: number;
    hasBackDated: boolean;
  };
}

interface CommitSummary {
  batchId?: string;
  totalRows: number;
  succeededCount: number;
  newCustomersCreated: number;
  existingClosedLoansCreated: number;
  renewedTermsCreated: number;
  skippedCount: number;
  failedCount: number;
  totalDisbursed: number;
  totalRecovery: number;
  totalPaidTillDate: number;
  totalPending: number;
  markPaidFromStart: boolean;
  auditEntriesGenerated?: number;
}

interface CommitResultRow {
  rowNumber: number;
  name: string;
  status: "CREATED_NEW" | "CREATED_EXISTING_CLOSED" | "RENEWED_TERM" | "SKIPPED_DUPLICATE" | "FAILED";
  loanCode: string | null;
  termNumber: number | null;
  closedPreviousLoanCode: string | null;
  closureDate?: string | null;
  closureAmount?: number | null;
  principalAmount: number;
  recoveryAmount: number;
  paidTillDate: number;
  pendingBalance: number;
  error: string | null;
}

type Stage = "input" | "preview" | "confirm" | "done";

export default function BulkProcessPage() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const isAdmin = profile?.role === "ADMIN";

  const [stage, setStage] = useState<Stage>("input");
  const [csvText, setCsvText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [markPaidFromStart, setMarkPaidFromStart] = useState(true);
  const [duplicateActions, setDuplicateActions] = useState<Record<string, "skip" | "close_and_renew">>({});
  const [closureDates, setClosureDates] = useState<Record<string, string>>({});
  const [uncertainActions, setUncertainActions] = useState<Record<string, "use_existing" | "create_new" | "skip">>({});

  const [commitSummary, setCommitSummary] = useState<CommitSummary | null>(null);
  const [commitResults, setCommitResults] = useState<CommitResultRow[]>([]);

  const handleParsePreview = async () => {
    setErrorMsg(null);
    if (!csvText.trim()) {
      setErrorMsg(
        lang === "mr"
          ? "कृपया आधी CSV माहिती पेस्ट करा."
          : "Please paste CSV data before parsing."
      );
      return;
    }
    setParsing(true);
    try {
      const res = await fetch("/api/bulk-process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", csvText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        return;
      }
      setPreview(data);
      const defaultDupActions: Record<string, "skip" | "close_and_renew"> = {};
      const defaultClosureDates: Record<string, string> = {};
      const defaultUncertain: Record<string, "use_existing" | "create_new" | "skip"> = {};
      for (const r of (data.rows ?? []) as EnrichedBulkPreviewRow[]) {
        if (r.classification === "DUPLICATE_ACTIVE") {
          defaultDupActions[r.rowKey] = "skip";
          defaultClosureDates[r.rowKey] = r.loanStartDate || data.todayIST;
        }
        if (r.classification === "UNCERTAIN_MATCH") {
          defaultUncertain[r.rowKey] = "skip";
        }
      }
      setDuplicateActions(defaultDupActions);
      setClosureDates(defaultClosureDates);
      setUncertainActions(defaultUncertain);
      setMarkPaidFromStart(true);
      setStage("preview");
    } finally {
      setParsing(false);
    }
  };

  const confirmTotals = useMemo(() => {
    if (!preview) return null;
    let willProcessCount = 0;
    let newCount = 0;
    let existingClosedCount = 0;
    let renewCount = 0;
    let skipCount = 0;
    let totalDisbursed = 0;
    let totalRecovery = 0;
    let totalEstimatedPaid = 0;
    let totalOldRemainingToClose = 0;

    for (const r of preview.rows) {
      if (r.classification === "ERROR") continue;
      if (r.classification === "UNCERTAIN_MATCH") {
        const ua = uncertainActions[r.rowKey] ?? "skip";
        if (ua === "skip") {
          skipCount += 1;
          continue;
        }
        if (ua === "create_new") newCount += 1;
        else renewCount += 1;
      } else if (r.classification === "DUPLICATE_ACTIVE") {
        const choice = duplicateActions[r.rowKey] ?? "skip";
        if (choice !== "close_and_renew") {
          skipCount += 1;
          continue;
        }
        renewCount += 1;
        totalOldRemainingToClose += Number(r.existingActiveLoan?.remaining_contractual_repayment ?? 0);
      } else if (r.classification === "EXISTING_CLOSED") {
        existingClosedCount += 1;
      } else {
        newCount += 1;
      }

      willProcessCount += 1;
      totalDisbursed += r.loanAmount;
      totalRecovery += r.recoveryAmount;
      if (markPaidFromStart) {
        totalEstimatedPaid += r.estimatedPaidIfMarked;
      }
    }

    return {
      willProcessCount,
      newCount,
      existingClosedCount,
      renewCount,
      skipCount,
      totalDisbursed,
      totalRecovery,
      totalEstimatedPaid,
      totalEstimatedPending: Math.max(0, totalRecovery - totalEstimatedPaid),
      totalOldRemainingToClose,
    };
  }, [preview, duplicateActions, uncertainActions, markPaidFromStart]);

  const handleCommit = async () => {
    setErrorMsg(null);
    setCommitting(true);
    try {
      const res = await fetch("/api/bulk-process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "commit",
          csvText,
          markPaidFromStart,
          duplicateActions,
          closureDates,
          uncertainActions,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        if (data.preview) {
          setPreview(data.preview);
          setStage("preview");
        }
        return;
      }
      setCommitSummary(data.summary);
      setCommitResults(data.results ?? []);
      setStage("done");
    } finally {
      setCommitting(false);
    }
  };

  const resetAll = () => {
    setStage("input");
    setPreview(null);
    setCommitSummary(null);
    setCommitResults([]);
    setDuplicateActions({});
    setErrorMsg(null);
  };

  if (!isAdmin) {
    return (
      <AppShell>
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="flex items-center gap-3 p-6 text-sm text-amber-900">
            <Lock className="h-5 w-5 shrink-0" />
            <span>
              {lang === "mr"
                ? "बल्क प्रक्रिया फक्त Admin वापरकर्त्यांसाठी उपलब्ध आहे."
                : "Bulk Process is available only for Admin users."}
            </span>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 sm:text-2xl">
              <Upload className="h-5 w-5 text-primary" />
              {t.nav.bulkProcess}
            </h1>
            <p className="text-xs text-slate-500 sm:text-sm">
              {lang === "mr"
                ? "CSV फॉरमॅटमध्ये एकाच वेळी अनेक नवीन कर्जे जोडा, तपासा, दुबार ग्राहक हाताळा आणि पुष्टी करून जतन करा."
                : "Paste CSV data to bulk-import new loans, preview matched loan plans, handle duplicates, and confirm before saving."}
            </p>
          </div>
          {stage !== "input" && (
            <Button size="sm" variant="outline" onClick={resetAll} className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" />
              {lang === "mr" ? "नवीन CSV पेस्ट करा" : "Start Over / Re-import"}
            </Button>
          )}
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* ======================= STAGE 1: CSV INPUT ======================= */}
        {stage === "input" && (
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileSpreadsheet className="h-4 w-4 text-primary" />
                    {lang === "mr" ? "CSV डेटा येथे पेस्ट करा" : "Paste CSV Data"}
                  </CardTitle>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCsvText(SAMPLE_BULK_CSV)}
                    >
                      {lang === "mr" ? "नमुना डेटा भरा" : "Load Sample CSV"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCsvText("");
                        setErrorMsg(null);
                      }}
                    >
                      {t.common.reset}
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <textarea
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  rows={10}
                  spellCheck={false}
                  placeholder={SAMPLE_BULK_CSV}
                  className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 sm:text-sm"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-500">
                    {lang === "mr"
                      ? "तारीख फॉरमॅट: YYYY-MM-DD किंवा DD/MM/YYYY. एकच तारीख दिल्यास दुसरी तारीख 1 दिवसाच्या फरकाने आपोआप घेतली जाईल."
                      : "Date formats accepted: YYYY-MM-DD or DD/MM/YYYY. If only one date is provided, the other is auto-calculated with the 1-day rule."}
                  </p>
                  <Button
                    type="button"
                    onClick={handleParsePreview}
                    disabled={parsing || !csvText.trim()}
                    className="h-10 gap-1.5"
                  >
                    <Upload className="h-4 w-4" />
                    {parsing
                      ? t.common.loading
                      : lang === "mr"
                      ? "डेटा तपासा व प्रीव्ह्यू पहा →"
                      : "Parse & Preview →"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  {lang === "mr" ? "आवश्यक CSV फॉरमॅट मार्गदर्शिका" : "CSV Column Format Guide"}
                </CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto p-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Column</th>
                      <th className="px-3 py-2">{lang === "mr" ? "आवश्यक?" : "Required?"}</th>
                      <th className="px-3 py-2">{lang === "mr" ? "वर्णन / उदाहरण" : "Description / Example"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    <tr><td className="px-3 py-1.5 font-mono">name</td><td className="px-3 py-1.5 font-semibold text-rose-700">Yes</td><td className="px-3 py-1.5">Suresh Patil</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">loan_start_date</td><td className="px-3 py-1.5">Either</td><td className="px-3 py-1.5">Loan given date (e.g. 2026-12-10 or 10/12/2026)</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">daily_collection_start_date</td><td className="px-3 py-1.5">Either</td><td className="px-3 py-1.5">Daily collection start (defaults to loan_start_date + 1 day)</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">loan_amount</td><td className="px-3 py-1.5 font-semibold text-rose-700">Yes</td><td className="px-3 py-1.5">Principal given (e.g. 40000)</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">loan_tenure</td><td className="px-3 py-1.5 font-semibold text-rose-700">Yes</td><td className="px-3 py-1.5">Duration in days (e.g. 30, 45, 60)</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">per_day_collection</td><td className="px-3 py-1.5 font-semibold text-rose-700">Yes</td><td className="px-3 py-1.5">Daily installment (e.g. 1000)</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">recovery_amount</td><td className="px-3 py-1.5 text-slate-500">Optional</td><td className="px-3 py-1.5">Auto-calculated as daily × tenure if blank</td></tr>
                    <tr><td className="px-3 py-1.5 font-mono">mobile, address, notes</td><td className="px-3 py-1.5 text-slate-500">Optional</td><td className="px-3 py-1.5">Extra customer/loan details</td></tr>
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ======================= STAGE 2: PREVIEW & VALIDATION ======================= */}
        {stage === "preview" && preview && (
          <div className="space-y-4">
            {/* Header / Format Error Alert */}
            {preview.hasErrors && (
              <Card className="border-rose-400 bg-rose-50">
                <CardContent className="space-y-1.5 p-4 text-xs text-rose-900">
                  <p className="flex items-center gap-1.5 text-sm font-bold text-rose-800">
                    <AlertTriangle className="h-4 w-4" />
                    {lang === "mr"
                      ? "CSV फॉरमॅटमध्ये त्रुटी आढळल्या — कृपया दुरुस्त करून पुन्हा प्रयत्न करा"
                      : "Format Errors Found — Please Correct CSV Before Importing"}
                  </p>
                  {preview.headerError && <p className="font-mono">{preview.headerError}</p>}
                  {!preview.headerError && (
                    <p>
                      {lang === "mr"
                        ? `${preview.summary.errorCount} ओळींमध्ये त्रुटी आहेत. खाली लाल रंगात दाखवलेले बदल दुरुस्त करून पुन्हा पेस्ट करा.`
                        : `${preview.summary.errorCount} row(s) have format errors highlighted below. Go back, fix them, and re-parse.`}
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Quick Summary Pills */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className="rounded-lg border bg-white p-2.5 text-xs">
                <p className="text-slate-500">{lang === "mr" ? "एकूण ओळी" : "Total Rows"}</p>
                <p className="text-lg font-bold">{preview.summary.totalRows}</p>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs">
                <p className="text-emerald-700">{lang === "mr" ? "नवीन ग्राहक" : "New Users"}</p>
                <p className="text-lg font-bold text-emerald-800">{preview.summary.newCount}</p>
              </div>
              <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs">
                <p className="text-sky-700">{lang === "mr" ? "जुन्या ग्राहकाचे नवीन कर्ज" : "Closed → New Term"}</p>
                <p className="text-lg font-bold text-sky-800">{preview.summary.existingClosedCount}</p>
              </div>
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs">
                <p className="text-amber-800">{lang === "mr" ? "दुबार सक्रिय ग्राहक" : "Duplicate Active"}</p>
                <p className="text-lg font-bold text-amber-900">{preview.summary.duplicateActiveCount}</p>
              </div>
              <div className="rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-xs">
                <p className="text-rose-700">{lang === "mr" ? "त्रुटी" : "Errors"}</p>
                <p className="text-lg font-bold text-rose-800">{preview.summary.errorCount}</p>
              </div>
            </div>

            {/* Back-dated Collection Prompt */}
            {preview.summary.hasBackDated && !preview.hasErrors && (
              <Card className="border-2 border-amber-400 bg-amber-50">
                <CardContent className="space-y-2 p-4 text-xs text-amber-950">
                  <p className="text-sm font-bold">
                    {lang === "mr"
                      ? `${preview.summary.backDatedCount} कर्जांच्या तारखा मागील (Back-dated) आहेत!`
                      : `${preview.summary.backDatedCount} loan(s) have back-dated start / daily collection dates!`}
                  </p>
                  <p>
                    {lang === "mr"
                      ? "या कर्जांची दैनिक वसुली त्यांच्या सुरुवातीच्या तारखेपासून आजपर्यंत जमा (Paid) म्हणून नोंदवायची का?"
                      : "Do you want to mark daily collections as PAID from each loan's daily collection start date till today?"}
                  </p>
                  <div className="grid gap-2 pt-1 sm:grid-cols-2">
                    <label className="flex items-start gap-2 rounded border border-amber-300 bg-white p-2.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={markPaidFromStart}
                        onChange={() => setMarkPaidFromStart(true)}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>
                          {lang === "mr"
                            ? "होय — सुरुवातीच्या तारखेपासून आजपर्यंत जमा (Paid) नोंदवा"
                            : "Yes — Mark paid from daily collection start date till today"}
                        </strong>
                        <span className="block text-[11px] text-slate-600">
                          {lang === "mr" ? "अंदाजित जमा रक्कम: " : "Estimated paid till today: "}
                          <strong>{formatINR(confirmTotals?.totalEstimatedPaid ?? 0)}</strong>
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 rounded border border-amber-300 bg-white p-2.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={!markPaidFromStart}
                        onChange={() => setMarkPaidFromStart(false)}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>
                          {lang === "mr"
                            ? "नाही — प्रलंबित (Pending) ठेवा"
                            : "No — Keep daily collections pending"}
                        </strong>
                        <span className="block text-[11px] text-slate-600">
                          {lang === "mr" ? "आजपर्यंत जमा ₹0 राहील." : "₹0 marked paid initially."}
                        </span>
                      </span>
                    </label>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Duplicate Active Notice */}
            {preview.summary.duplicateActiveCount > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
                {lang === "mr"
                  ? "दुबार सक्रिय ग्राहक आढळले आहेत. तुम्ही त्यांना वगळून (Skip) स्वतंत्रपणे हाताळू शकता किंवा खाली थेट 'मागील कर्ज बंद करून नवीन टर्म सुरू करा' हा पर्याय निवडू शकता."
                  : "Duplicate active customer(s) found. By default they are skipped to process separately, or you can explicitly choose 'Close previous loan & start new Term' per row below."}
              </div>
            )}

            {/* Preview Table */}
            {preview.rows.length > 0 && (
              <Card>
                <CardContent className="overflow-x-auto p-0">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                      <tr>
                        <th className="px-2.5 py-2.5">#</th>
                        <th className="px-2.5 py-2.5">{t.customers.fullName}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "कर्ज रक्कम" : "Loan Amt"}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "कालावधी" : "Tenure"}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "दैनिक" : "Per Day"}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "एकूण येणे" : "Recovery"}</th>
                        <th className="px-2.5 py-2.5">{t.loans.plan}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "कर्ज दिले" : "Loan Start"}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "वसुली सुरू" : "Daily Start"}</th>
                        <th className="px-2.5 py-2.5">{lang === "mr" ? "स्थिती / कृती" : "Status / Action"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {preview.rows.map((r) => (
                        <tr
                          key={r.rowKey}
                          className={
                            r.classification === "ERROR"
                              ? "bg-rose-50"
                              : r.classification === "DUPLICATE_ACTIVE"
                              ? "bg-amber-50/70"
                              : "hover:bg-slate-50"
                          }
                        >
                          <td className="px-2.5 py-2 font-mono">{r.rowNumber}</td>
                          <td className="px-2.5 py-2 font-bold text-slate-900">
                            {r.name || "-"}
                            {r.errors.length > 0 && (
                              <ul className="mt-1 list-disc pl-4 font-normal text-[11px] text-rose-700">
                                {r.errors.map((e, idx) => (
                                  <li key={idx}>{e}</li>
                                ))}
                              </ul>
                            )}
                            {r.warnings.length > 0 && r.errors.length === 0 && (
                              <p className="mt-0.5 font-normal text-[10px] text-slate-500">
                                {r.warnings.join(" ")}
                              </p>
                            )}
                          </td>
                          <td className="px-2.5 py-2 font-semibold">{r.loanAmount > 0 ? formatINR(r.loanAmount) : "-"}</td>
                          <td className="px-2.5 py-2">{r.loanTenure > 0 ? `${r.loanTenure}d` : "-"}</td>
                          <td className="px-2.5 py-2">{r.perDayCollection > 0 ? formatINR(r.perDayCollection) : "-"}</td>
                          <td className="px-2.5 py-2 font-semibold">{r.recoveryAmount > 0 ? formatINR(r.recoveryAmount) : "-"}</td>
                          <td className="px-2.5 py-2">
                            {r.matchedPlan ? (
                              <span className="inline-block rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                                {r.matchedPlan.plan_uid} — {r.matchedPlan.name}
                              </span>
                            ) : (
                              <span className="inline-block rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {lang === "mr" ? "नवीन योजना तयार होईल" : "Auto-create & save plan"}
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-2 whitespace-nowrap">{formatDateDDMMYYYY(r.loanStartDate)}</td>
                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <span className="font-semibold text-primary">
                              {formatDateDDMMYYYY(r.dailyCollectionStartDate)}
                            </span>
                            {r.isBackDated && r.daysElapsedTillToday > 0 && (
                              <span className="block text-[10px] text-amber-800">
                                {r.daysElapsedTillToday}d ({formatINR(r.estimatedPaidIfMarked)})
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-2">
                            {r.classification === "NEW" && (
                              <span className="inline-block rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                NEW (T1)
                              </span>
                            )}
                            {r.classification === "EXISTING_CLOSED" && (
                              <span className="inline-block rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                                TERM #{r.nextTermNumber}
                              </span>
                            )}
                            {r.classification === "ERROR" && (
                              <span className="inline-block rounded bg-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-900">
                                ERROR
                              </span>
                            )}
                            {r.classification === "DUPLICATE_ACTIVE" && r.existingActiveLoan && (
                              <div className="space-y-1.5 min-w-[230px]">
                                <p className="text-[10px] font-semibold text-amber-900">
                                  Matched: {r.matchedExistingName} ({r.existingCustomerCode}) • Active: {r.existingActiveLoan.loan_code}
                                </p>
                                <p className="text-[10px] text-slate-600">
                                  Old: {formatINR(r.existingActiveLoan.principal_amount)} | Paid: {formatINR(r.existingActiveLoan.total_actual_received)} | Full Closure: <strong className="text-rose-700">{formatINR(r.existingActiveLoan.remaining_contractual_repayment)}</strong>
                                </p>
                                <select
                                  value={duplicateActions[r.rowKey] ?? "skip"}
                                  onChange={(e) =>
                                    setDuplicateActions({
                                      ...duplicateActions,
                                      [r.rowKey]: e.target.value as "skip" | "close_and_renew",
                                    })
                                  }
                                  className="w-full rounded border border-amber-400 bg-white px-1.5 py-1 text-[11px] font-medium"
                                >
                                  <option value="skip">
                                    {lang === "mr" ? "वगळा (स्वतंत्रपणे करा)" : "Skip (process separately)"}
                                  </option>
                                  <option value="close_and_renew">
                                    {lang === "mr"
                                      ? `जुने बंद करा व Term #${r.nextTermNumber} सुरू करा`
                                      : `Preclose old & start Term #${r.nextTermNumber}`}
                                  </option>
                                </select>
                                {duplicateActions[r.rowKey] === "close_and_renew" && (
                                  <div className="space-y-1 rounded border border-amber-300 bg-white p-1.5 text-[10px]">
                                    <label className="block font-semibold text-slate-700">
                                      {lang === "mr" ? "बंद दिनांक:" : "Closure Date:"}
                                      <input
                                        type="date"
                                        value={closureDates[r.rowKey] ?? r.loanStartDate}
                                        onChange={(e) =>
                                          setClosureDates({
                                            ...closureDates,
                                            [r.rowKey]: e.target.value,
                                          })
                                        }
                                        className="ml-1 rounded border px-1 py-0.5 text-[10px]"
                                      />
                                    </label>
                                    <p className="text-slate-600">
                                      {lang === "mr"
                                        ? `या तारखेचा हप्ता (${formatINR(r.existingActiveLoan.daily_installment)}) धरून संपूर्ण ${formatINR(r.existingActiveLoan.remaining_contractual_repayment)} जमा होतील.`
                                        : `Closure-date installment (${formatINR(r.existingActiveLoan.daily_installment)}) is included in full closure ${formatINR(r.existingActiveLoan.remaining_contractual_repayment)}.`}
                                    </p>
                                    {(closureDates[r.rowKey] ?? r.loanStartDate) > r.dailyCollectionStartDate && (
                                      <p className="font-bold text-rose-700">
                                        ⚠ New collection start should be on/after closure date!
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                            {r.classification === "UNCERTAIN_MATCH" && (
                              <div className="space-y-1 min-w-[200px]">
                                <p className="text-[10px] font-bold text-purple-900">
                                  Similar Marathi name: {r.uncertainMatches.map((m) => `${m.customer_code} ${m.full_name} (${m.score}%)`).join(", ")}
                                </p>
                                <select
                                  value={uncertainActions[r.rowKey] ?? "skip"}
                                  onChange={(e) =>
                                    setUncertainActions({
                                      ...uncertainActions,
                                      [r.rowKey]: e.target.value as "use_existing" | "create_new" | "skip",
                                    })
                                  }
                                  className="w-full rounded border border-purple-400 bg-white px-1.5 py-1 text-[11px] font-medium"
                                >
                                  <option value="skip">Skip (review manually)</option>
                                  <option value="use_existing">Same customer (keep existing ID)</option>
                                  <option value="create_new">Different person (create new)</option>
                                </select>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            )}

            <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" variant="outline" onClick={() => setStage("input")} className="gap-1.5">
                <ArrowLeft className="h-4 w-4" />
                {lang === "mr" ? "मागे जा व CSV दुरुस्त करा" : "Back to Edit CSV"}
              </Button>
              <Button
                type="button"
                disabled={preview.hasErrors || !confirmTotals || confirmTotals.willProcessCount === 0}
                onClick={() => setStage("confirm")}
              >
                {lang === "mr"
                  ? `तपशील तपासा व पुष्टी करा (${confirmTotals?.willProcessCount ?? 0} कर्जे) →`
                  : `Confirm Import (${confirmTotals?.willProcessCount ?? 0} loans) →`}
              </Button>
            </div>
          </div>
        )}

        {/* ======================= STAGE 3: FINAL CONFIRMATION ======================= */}
        {stage === "confirm" && preview && confirmTotals && (
          <Card className="border-2 border-primary/40">
            <CardHeader className="border-b bg-sky-50">
              <CardTitle className="text-base text-slate-900">
                {lang === "mr" ? "बल्क इम्पोर्ट अंतिम पुष्टी" : "Confirm Bulk Loan Import"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 p-4 sm:p-5">
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 leading-relaxed">
                {lang === "mr"
                  ? `तुम्ही ${confirmTotals.willProcessCount} कर्जे (${confirmTotals.newCount} नवीन ग्राहक, ${confirmTotals.existingClosedCount} बंद ग्राहकांचे नवीन कर्ज, ${confirmTotals.renewCount} जुने बंद करून नवीन Term सुरू) इम्पोर्ट करणार आहात. ${confirmTotals.skipCount > 0 ? `${confirmTotals.skipCount} दुबार सक्रिय ग्राहक वगळले जातील.` : ""} ${markPaidFromStart ? `सुरुवातीच्या तारखेपासून आजपर्यंत अंदाजित ${formatINR(confirmTotals.totalEstimatedPaid)} जमा म्हणून नोंदवले जातील.` : "सर्व दैनिक हप्ते प्रलंबित राहतील."}`
                  : `You are about to process ${confirmTotals.willProcessCount} loan(s): ${confirmTotals.newCount} new customer(s), ${confirmTotals.existingClosedCount} new term(s) for closed customers, and ${confirmTotals.renewCount} renewal(s) closing previous active loan(s) first (previous loans move to History Only). ${confirmTotals.skipCount > 0 ? `${confirmTotals.skipCount} duplicate active user(s) will be skipped.` : ""} ${markPaidFromStart ? `Back-dated daily collections till today will be marked PAID (~${formatINR(confirmTotals.totalEstimatedPaid)}).` : "Daily collections will remain PENDING."}`}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-md border bg-white p-3">
                  <span className="text-slate-500">{lang === "mr" ? "एकूण वितरित मुद्दल" : "Total Disbursed"}</span>
                  <p className="text-base font-bold text-slate-900">{formatINR(confirmTotals.totalDisbursed)}</p>
                </div>
                <div className="rounded-md border bg-white p-3">
                  <span className="text-slate-500">{lang === "mr" ? "एकूण येणे रक्कम" : "Total Recovery"}</span>
                  <p className="text-base font-bold text-slate-900">{formatINR(confirmTotals.totalRecovery)}</p>
                </div>
                <div className="rounded-md border bg-emerald-50 p-3">
                  <span className="text-emerald-700">{lang === "mr" ? "अंदाजित जमा" : "Est. Paid Till Today"}</span>
                  <p className="text-base font-bold text-emerald-800">{formatINR(confirmTotals.totalEstimatedPaid)}</p>
                </div>
                <div className="rounded-md border bg-amber-50 p-3">
                  <span className="text-amber-700">{lang === "mr" ? "अंदाजित बाकी" : "Est. Pending"}</span>
                  <p className="text-base font-bold text-amber-900">{formatINR(confirmTotals.totalEstimatedPending)}</p>
                </div>
              </div>

              {confirmTotals.renewCount > 0 && (
                <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                  {lang === "mr"
                    ? `नोंद: ${confirmTotals.renewCount} दुबार ग्राहकांची मागील बाकी रक्कम (${formatINR(confirmTotals.totalOldRemainingToClose)}) जमा दाखवून बंद केली जाईल व त्यांचे नवीन कर्ज सक्रिय राहील.`
                    : `Note: ${confirmTotals.renewCount} previous active loan(s) totaling ${formatINR(confirmTotals.totalOldRemainingToClose)} pending will be marked PRECLOSED (money received) and excluded from active calculations.`}
                </div>
              )}

              <div className="flex flex-wrap justify-between gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setStage("preview")} className="gap-1.5">
                  <ArrowLeft className="h-4 w-4" />
                  {t.common.back}
                </Button>
                <Button type="button" onClick={handleCommit} disabled={committing} className="h-10 gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  {committing
                    ? t.common.loading
                    : lang === "mr"
                    ? "पुष्टी करा व सर्व डेटा प्रोसेस करा"
                    : "Confirm & Process All"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ======================= STAGE 4: OVERALL SUMMARY ======================= */}
        {stage === "done" && commitSummary && (
          <div className="space-y-4">
            <Card className="border-2 border-emerald-400 bg-emerald-50/40">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base text-emerald-900">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  {lang === "mr" ? "बल्क प्रक्रिया पूर्ण झाली — एकूण सारांश" : "Bulk Processing Complete — Overall Summary"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                  <div className="rounded-md border bg-white p-3">
                    <span className="text-slate-500">{lang === "mr" ? "यशस्वी" : "Succeeded"}</span>
                    <p className="text-xl font-bold text-emerald-700">{commitSummary.succeededCount}</p>
                    <p className="text-[10px] text-slate-500">
                      New: {commitSummary.newCustomersCreated} | Term+: {commitSummary.existingClosedLoansCreated + commitSummary.renewedTermsCreated}
                    </p>
                  </div>
                  <div className="rounded-md border bg-white p-3">
                    <span className="text-slate-500">{lang === "mr" ? "वगळलेले / अयशस्वी" : "Skipped / Failed"}</span>
                    <p className="text-xl font-bold text-amber-800">
                      {commitSummary.skippedCount} / <span className="text-rose-700">{commitSummary.failedCount}</span>
                    </p>
                  </div>
                  <div className="rounded-md border bg-white p-3">
                    <span className="text-slate-500">{lang === "mr" ? "एकूण वितरित / येणे" : "Disbursed / Recovery"}</span>
                    <p className="text-sm font-bold">{formatINR(commitSummary.totalDisbursed)}</p>
                    <p className="text-[11px] text-slate-600">{formatINR(commitSummary.totalRecovery)}</p>
                  </div>
                  <div className="rounded-md border bg-white p-3">
                    <span className="text-slate-500">{lang === "mr" ? "जमा / बाकी" : "Paid / Pending"}</span>
                    <p className="text-sm font-bold text-emerald-700">{formatINR(commitSummary.totalPaidTillDate)}</p>
                    <p className="text-[11px] font-semibold text-amber-800">{formatINR(commitSummary.totalPending)}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link href="/customers"><Button size="sm">{t.nav.customers}</Button></Link>
                  <Link href="/loans"><Button size="sm" variant="outline">{t.nav.loans}</Button></Link>
                  <Link href="/dashboard"><Button size="sm" variant="outline">{t.nav.dashboard}</Button></Link>
                  {commitSummary.batchId && (
                    <Link href={`/audit-logs?batchId=${encodeURIComponent(commitSummary.batchId)}`}>
                      <Button size="sm" variant="outline">Audit Logs ({commitSummary.auditEntriesGenerated ?? 0})</Button>
                    </Link>
                  )}
                  <Button size="sm" variant="secondary" onClick={resetAll}>
                    {lang === "mr" ? "आणखी CSV इम्पोर्ट करा" : "Import Another CSV"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="overflow-x-auto p-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">{t.customers.fullName}</th>
                      <th className="px-3 py-2">{t.common.status}</th>
                      <th className="px-3 py-2">{t.loans.loanId}</th>
                      <th className="px-3 py-2">{lang === "mr" ? "वितरित" : "Disbursed"}</th>
                      <th className="px-3 py-2">{lang === "mr" ? "जमा" : "Paid"}</th>
                      <th className="px-3 py-2">{lang === "mr" ? "बाकी" : "Pending"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {commitResults.map((res) => (
                      <tr key={`${res.rowNumber}-${res.name}`}>
                        <td className="px-3 py-2 font-mono">{res.rowNumber}</td>
                        <td className="px-3 py-2 font-semibold">{res.name}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              res.status === "FAILED"
                                ? "bg-rose-100 text-rose-800"
                                : res.status === "SKIPPED_DUPLICATE"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            {res.status}
                          </span>
                          {res.closedPreviousLoanCode && (
                            <span className="ml-1 text-[10px] text-slate-500">
                              (closed {res.closedPreviousLoanCode})
                            </span>
                          )}
                          {res.error && <p className="mt-0.5 text-[10px] text-rose-700">{res.error}</p>}
                        </td>
                        <td className="px-3 py-2 font-mono text-primary">
                          {res.loanCode ? `${res.loanCode} (T${res.termNumber ?? 1})` : "-"}
                        </td>
                        <td className="px-3 py-2">{formatINR(res.principalAmount)}</td>
                        <td className="px-3 py-2 font-semibold text-emerald-700">{formatINR(res.paidTillDate)}</td>
                        <td className="px-3 py-2 font-semibold text-amber-800">{formatINR(res.pendingBalance)}</td>
                      </tr>
                    ))}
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

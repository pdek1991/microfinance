"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { formatDateDDMMYYYY, formatISTDateTime } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import { Eye, FileDown, Search, ShieldAlert, X } from "lucide-react";

interface AuditLogRow {
  id: string;
  entity_type: string;
  action: string;
  field_name: string | null;
  batch_id?: string | null;
  original_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
  profiles?: { full_name: string; email: string; username?: string };
  customers?: { customer_code: string; full_name: string };
  loans?: { loan_code: string };
}

const MONEY_KEYS = new Set([
  "amount",
  "principal_amount",
  "daily_installment",
  "total_contractual_repayment",
  "total_actual_received",
  "remaining_contractual_repayment",
  "closure_amount",
  "settlement_amount",
  "totalDisbursed",
  "totalRecovery",
  "totalPaidTillDate",
  "totalPending",
]);

const DATE_KEYS = new Set([
  "start_date",
  "collection_start_date",
  "disbursed_date",
  "expected_end_date",
  "closed_date",
  "closure_date",
  "payment_date",
  "date",
]);

function formatValue(key: string, val: unknown): string {
  if (val === null || val === undefined || val === "") return "-";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (MONEY_KEYS.has(key) && (typeof val === "number" || !Number.isNaN(Number(val)))) {
    return formatINR(Number(val));
  }
  if (DATE_KEYS.has(key) && typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val)) {
    return formatDateDDMMYYYY(val);
  }
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function humanizeKey(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function summarizeAuditRow(log: AuditLogRow, lang: "mr" | "en"): string {
  const nv = log.new_value ?? {};
  const ov = log.original_value ?? {};
  const amt = nv.amount ?? nv.closure_amount ?? nv.principal_amount;
  const dateVal = nv.date ?? nv.payment_date ?? nv.closure_date ?? nv.collection_start_date;

  if (log.action === "BULK_PROCESS_COMPLETED") {
    const ok = Number(nv.succeededCount ?? 0);
    const skip = Number(nv.skippedCount ?? 0);
    const fail = Number(nv.failedCount ?? 0);
    return lang === "mr"
      ? `बल्क प्रक्रिया: ${ok} यशस्वी, ${skip} वगळले, ${fail} अयशस्वी (क्लिक करून सर्व ग्राहक पहा)`
      : `Bulk Batch: ${ok} succeeded, ${skip} skipped, ${fail} failed (click to preview all rows)`;
  }
  if (log.action === "BULK_CUSTOMER_CREATED" || log.action === "BULK_LOAN_CREATED" || log.action === "BULK_LOAN_RENEWED") {
    const p = nv.principal_amount ? formatINR(Number(nv.principal_amount)) : "";
    const d = dateVal ? formatDateDDMMYYYY(String(dateVal)) : "";
    return `${lang === "mr" ? "कर्ज सुरू" : "Loan Started"} ${p}${d ? ` • ${d}` : ""}`;
  }
  if (log.action === "BULK_LOAN_PRECLOSED" || log.action === "LOAN_PRECLOSED") {
    const c = nv.closure_amount ? formatINR(Number(nv.closure_amount)) : "";
    return `${lang === "mr" ? "मुदतपूर्व बंद" : "Preclosed"} ${c}`;
  }
  if (log.action === "DAILY_COLLECTION_RECORDED" || log.action === "DAILY_COLLECTION_AUTO_FILLED" || log.action === "DAILY_COLLECTION_EDITED") {
    return `${lang === "mr" ? "दैनिक वसुली" : "Daily"}: ${amt !== undefined ? formatINR(Number(amt)) : "-"}${dateVal ? ` (${formatDateDDMMYYYY(String(dateVal))})` : ""}`;
  }
  if (log.action === "MARKED_NOT_RECEIVED") {
    return `${lang === "mr" ? "अप्राप्त (₹0)" : "Not Received (₹0)"}${dateVal ? ` (${formatDateDDMMYYYY(String(dateVal))})` : ""}`;
  }
  if (log.action === "LOAN_PLAN_AUTO_CREATED") {
    return `${lang === "mr" ? "नवीन योजना तयार" : "Plan Auto-Created"}: ${String(nv.name ?? "")}`;
  }
  if (log.action === "LOAN_AUTO_COMPLETED") {
    return lang === "mr" ? "कर्ज पूर्ण बंद (Auto-Completed)" : "Loan Auto-Completed";
  }
  if (ov.start_date && nv.start_date && ov.start_date !== nv.start_date) {
    return `${lang === "mr" ? "तारीख बदल" : "Date"}: ${formatDateDDMMYYYY(String(ov.start_date))} → ${formatDateDDMMYYYY(String(nv.start_date))}`;
  }
  return log.reason || log.action.replace(/_/g, " ");
}

function AuditLogsInner() {
  const { lang, t } = useLanguage();
  const { profile, loading: authLoading } = useAuth();
  const searchParams = useSearchParams();

  const [entityType, setEntityType] = useState("ALL");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [batchId, setBatchId] = useState(searchParams.get("batchId") ?? "");
  const [q, setQ] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Preview Modal State
  const [selectedLog, setSelectedLog] = useState<AuditLogRow | null>(null);
  const [batchRows, setBatchRows] = useState<AuditLogRow[]>([]);
  const [loadingBatch, setLoadingBatch] = useState(false);

  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams();
    if (entityType !== "ALL") params.set("entityType", entityType);
    if (actionFilter !== "ALL") params.set("action", actionFilter);
    if (batchId.trim()) params.set("batchId", batchId.trim());
    if (q.trim()) params.set("q", q.trim());
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);
    return params.toString();
  }, [entityType, actionFilter, batchId, q, fromDate, toDate]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString();
      const logsRes = await fetch(`/api/audit-logs?${qs}`);
      if (logsRes.ok) {
        const data = await logsRes.json();
        setLogs(data.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleOpenPreview = async (log: AuditLogRow) => {
    setSelectedLog(log);
    setBatchRows([]);
    const rowBatchId = String(log.batch_id ?? log.new_value?.batch_id ?? "").trim();
    if (log.action === "BULK_PROCESS_COMPLETED" && rowBatchId) {
      setLoadingBatch(true);
      try {
        const res = await fetch(`/api/audit-logs?batchId=${encodeURIComponent(rowBatchId)}&limit=500`);
        if (res.ok) {
          const data = await res.json();
          setBatchRows(
            ((data.logs ?? []) as AuditLogRow[]).filter(
              (r) => r.id !== log.id && r.action !== "BULK_PROCESS_COMPLETED"
            )
          );
        }
      } finally {
        setLoadingBatch(false);
      }
    }
  };

  if (!authLoading && profile && profile.role !== "ADMIN") {
    return (
      <AppShell>
        <Card className="border-rose-200 bg-rose-50 max-w-lg">
          <CardContent className="flex items-center gap-3 p-5 text-sm text-rose-800">
            <ShieldAlert className="h-5 w-5 shrink-0" />
            <span>
              {lang === "mr"
                ? "ऑडिट नोंदी केवळ Admin साठी उपलब्ध आहेत."
                : "Audit Logs are restricted to Admin users only."}
            </span>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const exportUrl = `/api/audit-logs?${buildQueryString()}&format=csv`;

  const comparisonKeys = selectedLog
    ? Array.from(
        new Set([
          ...Object.keys(selectedLog.original_value ?? {}),
          ...Object.keys(selectedLog.new_value ?? {}),
        ])
      )
    : [];

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="page-sticky-header flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.audit.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">
              {lang === "mr"
                ? "तपशील पाहण्यासाठी कोणत्याही ओळीवर क्लिक करा. बल्क नोंदींसाठी सर्व ग्राहकांचा प्रीव्ह्यू उघडेल."
                : "Click any row to view clean details. Clicking a bulk entry opens a full preview of every customer row."}
            </p>
          </div>
          <a href={exportUrl}>
            <Button size="sm" variant="outline" className="h-9 gap-1.5">
              <FileDown className="h-4 w-4" />
              {t.common.exportCsv}
            </Button>
          </a>
        </div>

        {/* Filters */}
        <Card>
          <CardContent className="grid gap-2.5 p-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={lang === "mr" ? "ग्राहक / कर्ज शोधा" : "Search customer / loan"}
                className="h-9 pl-8 text-xs"
              />
            </div>
            <Input
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              placeholder="Batch ID (BULK / RECON)"
              className="h-9 text-xs"
            />
            <Select value={entityType} onChange={(e) => setEntityType(e.target.value)} className="h-9 text-xs">
              <option value="ALL">All Entities</option>
              <option value="CUSTOMER">CUSTOMER</option>
              <option value="LOAN">LOAN</option>
              <option value="LOAN_PLAN">LOAN_PLAN</option>
              <option value="LOAN_CLOSURE">LOAN_CLOSURE</option>
              <option value="COLLECTION_SCHEDULE">COLLECTION_SCHEDULE</option>
              <option value="PAYMENT_TRANSACTION">PAYMENT_TRANSACTION</option>
              <option value="PAYMENT_REVERSAL">PAYMENT_REVERSAL</option>
              <option value="DAILY_COLLECTION_APPROVAL">DAILY_COLLECTION_APPROVAL</option>
              <option value="SYSTEM">SYSTEM</option>
            </Select>
            <Select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className="h-9 text-xs">
              <option value="ALL">All Actions</option>
              <option value="BULK_PROCESS_COMPLETED">BULK_PROCESS_COMPLETED</option>
              <option value="BULK_CUSTOMER_CREATED">BULK_CUSTOMER_CREATED</option>
              <option value="BULK_LOAN_CREATED">BULK_LOAN_CREATED</option>
              <option value="BULK_LOAN_PRECLOSED">BULK_LOAN_PRECLOSED</option>
              <option value="BULK_LOAN_RENEWED">BULK_LOAN_RENEWED</option>
              <option value="LOAN_PLAN_AUTO_CREATED">LOAN_PLAN_AUTO_CREATED</option>
              <option value="LOAN_AUTO_COMPLETED">LOAN_AUTO_COMPLETED</option>
              <option value="LOAN_DATE_AND_DETAILS_EDITED">LOAN_DATE_AND_DETAILS_EDITED</option>
              <option value="CUSTOMER_DELETED">CUSTOMER_DELETED</option>
            </Select>
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 text-xs" />
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 text-xs" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="overflow-x-auto max-h-[68vh] p-0">
            <table className="w-full text-left text-xs">
              <thead>
                <tr>
                  <th className="px-3 py-2.5">{t.audit.timestamp}</th>
                  <th className="px-3 py-2.5">{t.customers.fullName}</th>
                  <th className="px-3 py-2.5">{t.loans.loanId}</th>
                  <th className="px-3 py-2.5">{t.audit.action}</th>
                  <th className="px-3 py-2.5">{lang === "mr" ? "तपशील सारांश" : "Summary"}</th>
                  <th className="px-3 py-2.5">{t.audit.actor}</th>
                  <th className="px-3 py-2.5">{lang === "mr" ? "पहा" : "View"}</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => {
                    const nv = log.new_value;
                    const ov = log.original_value;
                    const custName = log.customers?.full_name ?? String(nv?.customer_name ?? ov?.customer_name ?? (log.action === "BULK_PROCESS_COMPLETED" ? "Bulk Batch" : "-"));
                    const loanCode = log.loans?.loan_code ?? String(nv?.loan_code ?? ov?.loan_code ?? "-");
                    const isBulk = log.action === "BULK_PROCESS_COMPLETED";
                    return (
                      <tr
                        key={log.id}
                        onClick={() => handleOpenPreview(log)}
                        className={`cursor-pointer ${isBulk ? "!bg-sky-50/70" : ""}`}
                      >
                        <td className="px-3 py-2.5 whitespace-nowrap">{formatISTDateTime(log.created_at)}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{custName}</td>
                        <td className="px-3 py-2.5 font-mono text-primary whitespace-nowrap">{loanCode}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${isBulk ? "bg-sky-200 text-sky-950" : "bg-slate-100 text-slate-800"}`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{summarizeAuditRow(log, lang)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{log.profiles?.username || log.profiles?.email || "-"}</td>
                        <td className="px-3 py-2.5">
                          <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]">
                            <Eye className="h-3 w-3" />
                            {lang === "mr" ? "पहा" : "View"}
                          </Button>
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

      {/* Preview-Style Audit Detail Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4">
          <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white shadow-2xl">
            <CardHeader className="sticky top-0 z-10 border-b bg-slate-50 px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base text-slate-900">
                    {selectedLog.action}
                    {Boolean(selectedLog.batch_id || selectedLog.new_value?.batch_id) && (
                      <span className="ml-2 font-mono text-xs font-normal text-primary">
                        ({String(selectedLog.batch_id ?? selectedLog.new_value?.batch_id)})
                      </span>
                    )}
                  </CardTitle>
                  <p className="text-xs text-slate-500">
                    {formatISTDateTime(selectedLog.created_at)} •{" "}
                    {selectedLog.profiles?.username || selectedLog.profiles?.email || "-"} •{" "}
                    {selectedLog.reason || "-"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  className="rounded p-1 text-slate-500 hover:bg-slate-200"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 p-4">
              {selectedLog.action === "BULK_PROCESS_COMPLETED" ? (
                <>
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div className="rounded border bg-slate-50 p-2.5"><span className="text-slate-500">Succeeded</span><p className="text-lg font-bold text-emerald-700">{String(selectedLog.new_value?.succeededCount ?? 0)}</p></div>
                    <div className="rounded border bg-slate-50 p-2.5"><span className="text-slate-500">Skipped / Failed</span><p className="text-lg font-bold text-amber-800">{String(selectedLog.new_value?.skippedCount ?? 0)} / {String(selectedLog.new_value?.failedCount ?? 0)}</p></div>
                    <div className="rounded border bg-slate-50 p-2.5"><span className="text-slate-500">Disbursed</span><p className="text-base font-bold">{formatINR(Number(selectedLog.new_value?.totalDisbursed ?? 0))}</p></div>
                    <div className="rounded border bg-slate-50 p-2.5"><span className="text-slate-500">Paid Till Date</span><p className="text-base font-bold text-emerald-700">{formatINR(Number(selectedLog.new_value?.totalPaidTillDate ?? 0))}</p></div>
                  </div>
                  <div className="overflow-x-auto rounded border">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr>
                          <th className="px-2.5 py-2">{t.customers.fullName}</th>
                          <th className="px-2.5 py-2">{t.loans.loanId}</th>
                          <th className="px-2.5 py-2">{t.audit.action}</th>
                          <th className="px-2.5 py-2">{lang === "mr" ? "कर्ज रक्कम" : "Amount"}</th>
                          <th className="px-2.5 py-2">{lang === "mr" ? "दिनांक" : "Dates"}</th>
                          <th className="px-2.5 py-2">{lang === "mr" ? "जमा / बाकी" : "Paid / Rem"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loadingBatch ? (
                          <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-500">{t.common.loading}</td></tr>
                        ) : batchRows.length === 0 ? (
                          <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-500">{t.common.noData}</td></tr>
                        ) : (
                          batchRows.map((br) => {
                            const bnv = br.new_value ?? {};
                            return (
                              <tr key={br.id}>
                                <td className="px-2.5 py-2 font-semibold">{br.customers?.full_name ?? String(bnv.customer_name ?? "-")}</td>
                                <td className="px-2.5 py-2 font-mono text-primary">{br.loans?.loan_code ?? String(bnv.loan_code ?? "-")}</td>
                                <td className="px-2.5 py-2 font-semibold">{br.action}</td>
                                <td className="px-2.5 py-2">
                                  {bnv.principal_amount ? formatINR(Number(bnv.principal_amount)) : bnv.closure_amount ? formatINR(Number(bnv.closure_amount)) : "-"}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  {bnv.collection_start_date ? formatDateDDMMYYYY(String(bnv.collection_start_date)) : bnv.closure_date ? formatDateDDMMYYYY(String(bnv.closure_date)) : "-"}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  {bnv.total_actual_received !== undefined ? formatINR(Number(bnv.total_actual_received)) : "-"}
                                  {" / "}
                                  {bnv.remaining_contractual_repayment !== undefined ? formatINR(Number(bnv.remaining_contractual_repayment)) : "-"}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="overflow-x-auto rounded border">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th className="px-3 py-2">{lang === "mr" ? "माहिती" : "Field"}</th>
                        <th className="px-3 py-2">{lang === "mr" ? "पूर्वीचे मूल्य" : "Previous Value"}</th>
                        <th className="px-3 py-2">{lang === "mr" ? "नवीन मूल्य" : "New Value"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparisonKeys.map((k) => (
                        <tr key={k}>
                          <td className="px-3 py-2 font-semibold text-slate-700">{humanizeKey(k)}</td>
                          <td className="px-3 py-2 text-slate-500">{formatValue(k, selectedLog.original_value?.[k])}</td>
                          <td className="px-3 py-2 font-bold text-slate-900">{formatValue(k, selectedLog.new_value?.[k])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-end">
                <Button type="button" variant="outline" onClick={() => setSelectedLog(null)}>
                  {t.common.close}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

export default function AuditLogsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm">Loading...</div>}>
      <AuditLogsInner />
    </Suspense>
  );
}

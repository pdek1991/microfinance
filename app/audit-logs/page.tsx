"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { formatISTDateTime } from "@/lib/calculations/date";
import { FileDown, Search, ShieldAlert } from "lucide-react";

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

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="page-sticky-header flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.audit.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">{t.audit.subtitle}</p>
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
              <option value="LOAN_CLOSURE">LOAN_CLOSURE</option>
              <option value="COLLECTION_SCHEDULE">COLLECTION_SCHEDULE</option>
              <option value="PAYMENT_TRANSACTION">PAYMENT_TRANSACTION</option>
              <option value="PAYMENT_REVERSAL">PAYMENT_REVERSAL</option>
              <option value="DAILY_COLLECTION_APPROVAL">DAILY_COLLECTION_APPROVAL</option>
              <option value="LOAN_PLAN">LOAN_PLAN</option>
              <option value="SYSTEM">SYSTEM</option>
            </Select>
            <Select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className="h-9 text-xs">
              <option value="ALL">All Actions</option>
              <option value="BULK_CUSTOMER_CREATED">BULK_CUSTOMER_CREATED</option>
              <option value="BULK_LOAN_CREATED">BULK_LOAN_CREATED</option>
              <option value="BULK_LOAN_PRECLOSED">BULK_LOAN_PRECLOSED</option>
              <option value="BULK_LOAN_RENEWED">BULK_LOAN_RENEWED</option>
              <option value="PDF_DATE_RECONCILIATION">PDF_DATE_RECONCILIATION</option>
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
                  <th className="px-3 py-2.5">Batch ID</th>
                  <th className="px-3 py-2.5">{t.customers.fullName}</th>
                  <th className="px-3 py-2.5">{t.loans.loanId}</th>
                  <th className="px-3 py-2.5">{t.audit.action}</th>
                  <th className="px-3 py-2.5">{t.audit.originalValue}</th>
                  <th className="px-3 py-2.5">{t.audit.newValue}</th>
                  <th className="px-3 py-2.5">{t.common.reason}</th>
                  <th className="px-3 py-2.5">{t.audit.actor}</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => {
                    const nv = log.new_value;
                    const ov = log.original_value;
                    const displayBatch = String(log.batch_id ?? nv?.batch_id ?? "-");
                    const custName = log.customers?.full_name ?? String(nv?.customer_name ?? ov?.customer_name ?? "-");
                    const custCode = log.customers?.customer_code ?? String(nv?.customer_code ?? ov?.customer_code ?? "");
                    const loanCode = log.loans?.loan_code ?? String(nv?.loan_code ?? ov?.loan_code ?? "-");
                    return (
                      <tr key={log.id} className="align-top">
                        <td className="px-3 py-2 whitespace-nowrap">{formatISTDateTime(log.created_at)}</td>
                        <td className="px-3 py-2 font-mono text-[10px] text-slate-600 whitespace-nowrap">{displayBatch}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{custName}</span>
                          {custCode && <span className="block font-mono text-[10px] text-slate-500">{custCode}</span>}
                        </td>
                        <td className="px-3 py-2 font-mono text-primary whitespace-nowrap">{loanCode}</td>
                        <td className="px-3 py-2 font-semibold text-primary whitespace-nowrap">{log.action}</td>
                        <td className="px-3 py-2 max-w-[200px] break-all font-mono text-[10px] text-slate-500">
                          {ov ? JSON.stringify(ov) : "-"}
                        </td>
                        <td className="px-3 py-2 max-w-[220px] break-all font-mono text-[10px] text-slate-700">
                          {nv ? JSON.stringify(nv) : "-"}
                        </td>
                        <td className="px-3 py-2 max-w-[200px]">{log.reason ?? "-"}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {log.profiles?.username || log.profiles?.email || "-"}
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

export default function AuditLogsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm">Loading...</div>}>
      <AuditLogsInner />
    </Suspense>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { formatISTDateTime } from "@/lib/calculations/date";

interface AuditLogRow {
  id: string;
  entity_type: string;
  action: string;
  field_name: string | null;
  original_value: unknown;
  new_value: unknown;
  reason: string | null;
  created_at: string;
  profiles?: { full_name: string; email: string };
}

export default function AuditLogsPage() {
  const { t } = useLanguage();
  const [entityType, setEntityType] = useState("ALL");
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/audit-logs?entityType=${encodeURIComponent(entityType)}`);
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [entityType]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.audit.title}</h1>
            <p className="text-sm text-slate-500">{t.audit.subtitle}</p>
          </div>
          <Select
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="w-56"
          >
            <option value="ALL">ALL</option>
            <option value="PAYMENT_TRANSACTION">PAYMENT_TRANSACTION</option>
            <option value="PAYMENT_REVERSAL">PAYMENT_REVERSAL</option>
            <option value="LOAN">LOAN</option>
            <option value="LOAN_CLOSURE">LOAN_CLOSURE</option>
            <option value="LOAN_RENEWAL">LOAN_RENEWAL</option>
            <option value="COLLECTION_SCHEDULE">COLLECTION_SCHEDULE</option>
            <option value="CUSTOMER">CUSTOMER</option>
            <option value="PROFILE">PROFILE</option>
          </Select>
        </div>

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3">{t.audit.timestamp}</th>
                  <th className="px-3 py-3">{t.audit.entity}</th>
                  <th className="px-3 py-3">{t.audit.action}</th>
                  <th className="px-3 py-3">{t.audit.field}</th>
                  <th className="px-3 py-3">{t.audit.originalValue}</th>
                  <th className="px-3 py-3">{t.audit.newValue}</th>
                  <th className="px-3 py-3">{t.common.reason}</th>
                  <th className="px-3 py-3">{t.audit.actor}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="align-top hover:bg-slate-50">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {formatISTDateTime(log.created_at)}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold">{log.entity_type}</td>
                      <td className="px-3 py-2.5 font-semibold text-primary">{log.action}</td>
                      <td className="px-3 py-2.5 font-mono">{log.field_name ?? "-"}</td>
                      <td className="px-3 py-2.5 max-w-[180px] truncate font-mono text-[11px] text-slate-500">
                        {log.original_value ? JSON.stringify(log.original_value) : "-"}
                      </td>
                      <td className="px-3 py-2.5 max-w-[180px] truncate font-mono text-[11px] text-slate-700">
                        {log.new_value ? JSON.stringify(log.new_value) : "-"}
                      </td>
                      <td className="px-3 py-2.5">{log.reason ?? "-"}</td>
                      <td className="px-3 py-2.5">{log.profiles?.email ?? "-"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

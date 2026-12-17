"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { formatISTDateTime } from "@/lib/calculations/date";
import type { Profile } from "@/types/database";
import { ShieldAlert } from "lucide-react";

interface AuditLogRow {
  id: string;
  entity_type: string;
  action: string;
  field_name: string | null;
  original_value: unknown;
  new_value: unknown;
  reason: string | null;
  created_at: string;
  profiles?: { full_name: string; email: string; username?: string };
}

export default function AuditLogsPage() {
  const { lang, t } = useLanguage();
  const [entityType, setEntityType] = useState("ALL");
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const [meRes, logsRes] = await Promise.all([
        fetch("/api/auth/me"),
        fetch(`/api/audit-logs?entityType=${encodeURIComponent(entityType)}`),
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        setProfile(me.profile);
      }
      if (logsRes.ok) {
        const data = await logsRes.json();
        setLogs(data.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [entityType]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  if (!loading && profile && profile.role !== "ADMIN") {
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

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.audit.title}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">{t.audit.subtitle}</p>
          </div>
          <Select
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="h-10 w-60"
          >
            <option value="ALL">ALL</option>
            <option value="DAILY_COLLECTION_APPROVAL">DAILY_COLLECTION_APPROVAL</option>
            <option value="COLLECTION_SCHEDULE">COLLECTION_SCHEDULE</option>
            <option value="PAYMENT_TRANSACTION">PAYMENT_TRANSACTION</option>
            <option value="PAYMENT_REVERSAL">PAYMENT_REVERSAL</option>
            <option value="LOAN">LOAN</option>
            <option value="LOAN_PLAN">LOAN_PLAN</option>
            <option value="LOAN_CLOSURE">LOAN_CLOSURE</option>
            <option value="CUSTOMER">CUSTOMER</option>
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
                      <td className="px-3 py-2.5">
                        {log.profiles?.username || log.profiles?.email || "-"}
                      </td>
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

"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatISTDateTime } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { CollectionBatch, CollectionBatchEntry } from "@/types/database";
import { CheckCircle, XCircle, Plus } from "lucide-react";

interface TelegramGroupRow {
  id: string;
  telegram_group_id: number;
  group_title: string;
  is_active: boolean;
}

interface TelegramUserRow {
  id: string;
  telegram_user_id: number;
  telegram_username: string | null;
  full_name: string;
  telegram_role: string;
  is_active: boolean;
}

interface NotificationLogRow {
  id: string;
  notification_type: string;
  message_text: string;
  delivery_status: string;
  created_at: string;
}

interface BatchWithEntries extends CollectionBatch {
  collection_batch_entries?: CollectionBatchEntry[];
}

export default function TelegramControlPage() {
  const { lang, t } = useLanguage();
  const [groups, setGroups] = useState<TelegramGroupRow[]>([]);
  const [users, setUsers] = useState<TelegramUserRow[]>([]);
  const [batches, setBatches] = useState<BatchWithEntries[]>([]);
  const [logs, setLogs] = useState<NotificationLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [newGroupId, setNewGroupId] = useState("");
  const [newGroupTitle, setNewGroupTitle] = useState("");

  const [newUserId, setNewUserId] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newUserFullName, setNewUserFullName] = useState("");
  const [newUserRole, setNewUserRole] = useState<"TELEGRAM_ADMIN" | "TELEGRAM_COLLECTOR" | "TELEGRAM_VIEWER">("TELEGRAM_COLLECTOR");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/telegram/batches");
      if (res.ok) {
        const data = await res.json();
        setGroups(data.groups ?? []);
        setUsers(data.users ?? []);
        setBatches(data.batches ?? []);
        setLogs(data.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const callAction = async (payload: Record<string, unknown>) => {
    setFeedback(null);
    const res = await fetch("/api/telegram/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return false;
    }
    setFeedback({ type: "ok", text: t.common.success });
    loadData();
    return true;
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.telegram.title}</h1>
          <p className="text-sm text-slate-500">{t.telegram.subtitle}</p>
        </div>

        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          {t.telegram.missingRuleNotice}
        </div>

        {feedback && (
          <div
            className={`rounded-md border px-4 py-2.5 text-sm ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Groups & Users */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{t.telegram.authorizedGroups}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await callAction({
                    action: "ADD_GROUP",
                    telegram_group_id: Number.parseInt(newGroupId, 10),
                    group_title: newGroupTitle,
                  });
                  if (ok) {
                    setNewGroupId("");
                    setNewGroupTitle("");
                  }
                }}
                className="flex flex-wrap gap-2"
              >
                <Input
                  required
                  placeholder="-1001234567890"
                  value={newGroupId}
                  onChange={(e) => setNewGroupId(e.target.value)}
                  className="w-40"
                />
                <Input
                  required
                  placeholder={lang === "mr" ? "गटाचे नाव" : "Group title"}
                  value={newGroupTitle}
                  onChange={(e) => setNewGroupTitle(e.target.value)}
                  className="flex-1"
                />
                <Button type="submit" size="sm" className="gap-1">
                  <Plus className="h-3.5 w-3.5" />
                  {t.telegram.addGroup}
                </Button>
              </form>
              <div className="space-y-1.5 text-xs">
                {groups.map((g) => (
                  <div key={g.id} className="flex items-center justify-between rounded bg-slate-50 px-3 py-2">
                    <span>
                      <strong>{g.group_title}</strong> ({g.telegram_group_id})
                    </span>
                    <StatusBadge status={g.is_active ? "ACTIVE" : "ARCHIVED"} />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t.telegram.authorizedUsers}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await callAction({
                    action: "ADD_USER",
                    telegram_user_id: Number.parseInt(newUserId, 10),
                    telegram_username: newUsername || null,
                    full_name: newUserFullName,
                    telegram_role: newUserRole,
                  });
                  if (ok) {
                    setNewUserId("");
                    setNewUsername("");
                    setNewUserFullName("");
                  }
                }}
                className="grid gap-2 sm:grid-cols-2"
              >
                <Input
                  required
                  placeholder="Telegram User ID"
                  value={newUserId}
                  onChange={(e) => setNewUserId(e.target.value)}
                />
                <Input
                  required
                  placeholder={t.customers.fullName}
                  value={newUserFullName}
                  onChange={(e) => setNewUserFullName(e.target.value)}
                />
                <Input
                  placeholder="@username"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                />
                <Select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as typeof newUserRole)}
                >
                  <option value="TELEGRAM_ADMIN">TELEGRAM_ADMIN</option>
                  <option value="TELEGRAM_COLLECTOR">TELEGRAM_COLLECTOR</option>
                  <option value="TELEGRAM_VIEWER">TELEGRAM_VIEWER</option>
                </Select>
                <Button type="submit" size="sm" className="sm:col-span-2">
                  {t.telegram.addUser}
                </Button>
              </form>
              <div className="space-y-1.5 text-xs">
                {users.map((u) => (
                  <div key={u.id} className="flex items-center justify-between rounded bg-slate-50 px-3 py-2">
                    <span>
                      <strong>{u.full_name}</strong> (ID: {u.telegram_user_id}) • {u.telegram_role}
                    </span>
                    <StatusBadge status={u.is_active ? "ACTIVE" : "ARCHIVED"} />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Batches */}
        <Card>
          <CardHeader>
            <CardTitle>{t.telegram.batches}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <p className="text-sm text-slate-500">{t.common.loading}</p>
            ) : batches.length === 0 ? (
              <p className="text-sm text-slate-500">{t.common.noData}</p>
            ) : (
              batches.map((b) => {
                const entries = b.collection_batch_entries ?? [];
                const missing = (b.reconciliation_summary as {
                  missingCustomers?: Array<{
                    customerCode: string;
                    customerName: string;
                    loanCode: string;
                    expectedAmount: number;
                  }>;
                } | null)?.missingCustomers;

                return (
                  <div key={b.id} className="rounded-lg border p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-sm font-bold text-primary">{b.batch_code}</span>{" "}
                        <StatusBadge status={b.status} />
                        <p className="mt-1 text-xs text-slate-500">
                          {formatISTDateTime(b.created_at)} • {t.common.date}: {b.batch_business_date ?? "-"}
                        </p>
                      </div>
                      {["AWAITING_CONFIRMATION", "PREVIEW_READY"].includes(b.status) && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="success"
                            onClick={() => callAction({ action: "CONFIRM_BATCH", batch_id: b.id })}
                            className="gap-1"
                          >
                            <CheckCircle className="h-3.5 w-3.5" />
                            {t.telegram.confirmBatch}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => callAction({ action: "CANCEL_BATCH", batch_id: b.id })}
                            className="gap-1"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {t.telegram.cancelBatch}
                          </Button>
                        </div>
                      )}
                    </div>

                    {entries.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b bg-slate-50 text-slate-600">
                            <tr>
                              <th className="px-2 py-1.5">#</th>
                              <th className="px-2 py-1.5">Raw Line</th>
                              <th className="px-2 py-1.5">{t.common.amount}</th>
                              <th className="px-2 py-1.5">{t.common.status}</th>
                              <th className="px-2 py-1.5">{t.common.reason}</th>
                              <th className="px-2 py-1.5">{t.common.actions}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {entries.map((entry) => (
                              <tr key={entry.id}>
                                <td className="px-2 py-1.5">{entry.line_number}</td>
                                <td className="px-2 py-1.5 font-mono">{entry.raw_line}</td>
                                <td className="px-2 py-1.5">
                                  {entry.parsed_amount ? formatINR(entry.parsed_amount) : "-"}
                                </td>
                                <td className="px-2 py-1.5">
                                  <StatusBadge status={entry.entry_status} />
                                </td>
                                <td className="px-2 py-1.5 text-slate-600">
                                  {lang === "mr" ? entry.error_message_mr : entry.error_message_en}
                                </td>
                                <td className="px-2 py-1.5">
                                  {["NEEDS_REVIEW", "DUPLICATE"].includes(entry.entry_status) &&
                                    entry.resolved_loan_id && (
                                      <div className="flex gap-1">
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-6 px-2 text-[11px]"
                                          onClick={() => {
                                            const reason = window.prompt(t.common.reason) || "Admin approved";
                                            callAction({
                                              action: "APPROVE_ENTRY",
                                              entry_id: entry.id,
                                              reason,
                                            });
                                          }}
                                        >
                                          {t.telegram.approveEntry}
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          className="h-6 px-2 text-[11px]"
                                          onClick={() =>
                                            callAction({ action: "REJECT_ENTRY", entry_id: entry.id })
                                          }
                                        >
                                          {t.telegram.rejectEntry}
                                        </Button>
                                      </div>
                                    )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {missing && missing.length > 0 && (
                      <div className="rounded bg-amber-50 p-3 text-xs text-amber-900">
                        <p className="font-semibold">
                          {t.telegram.missingCustomers} ({missing.length}):
                        </p>
                        <ul className="mt-1 list-disc pl-4">
                          {missing.map((m, idx) => (
                            <li key={idx}>
                              {m.customerCode} — {m.customerName} ({m.loanCode}) — {formatINR(m.expectedAmount)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Marathi Notification Logs */}
        <Card>
          <CardHeader>
            <CardTitle>{t.telegram.notificationLogs}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {logs.slice(0, 15).map((l) => (
              <div key={l.id} className="rounded border bg-slate-50 p-3">
                <div className="mb-1 flex items-center justify-between font-semibold">
                  <span>{l.notification_type}</span>
                  <span>
                    {l.delivery_status} • {formatISTDateTime(l.created_at)}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-slate-700">{l.message_text}</pre>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

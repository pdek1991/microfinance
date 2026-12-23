"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY, formatISTDateTime, getTodayIST } from "@/lib/calculations/date";
import { marathiSearchIncludes } from "@/lib/names/marathi-match";
import type { Loan, TelegramNotificationLog } from "@/types/database";
import { FileDown, FileSpreadsheet, Users, User, Send, CheckCircle2, Settings } from "lucide-react";

export default function ReportsPage() {
  const { lang, t } = useLanguage();
  const { profile } = useAuth();
  const today = getTodayIST();
  const [scope, setScope] = useState<"all" | "user">("all");
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [reportType, setReportType] = useState("all_users_ledger");
  const [loans, setLoans] = useState<Loan[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState("");
  const [userSearch, setUserSearch] = useState("");

  // Telegram state
  const [tgConfigured, setTgConfigured] = useState(false);
  const [tgSource, setTgSource] = useState<string>("NOT_CONFIGURED");
  const [tgLogs, setTgLogs] = useState<TelegramNotificationLog[]>([]);
  const [sendingTg, setSendingTg] = useState(false);
  const [tgFeedback, setTgFeedback] = useState<{ type: "ok" | "err" | "warn"; text: string } | null>(null);
  const [showTgSettings, setShowTgSettings] = useState(false);
  const [botTokenInput, setBotTokenInput] = useState("");
  const [chatIdInput, setChatIdInput] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const loadTelegramStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/telegram/settings");
      if (res.ok) {
        const data = await res.json();
        setTgConfigured(Boolean(data.configured));
        setTgSource(data.source ?? "NOT_CONFIGURED");
        setTgLogs(data.logs ?? []);
        if (data.chatId) {
          setChatIdInput((prev) => prev || data.chatId);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetch("/api/loans")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.loans) {
          setLoans(data.loans);
          if (data.loans[0]) setSelectedLoanId(data.loans[0].id);
        }
      });
    loadTelegramStatus();
  }, [loadTelegramStatus]);

  const filteredLoans = loans.filter((l) => {
    if (!userSearch.trim()) return true;
    const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
    const q = userSearch.toLowerCase();
    return (
      l.loan_code.toLowerCase().includes(q) ||
      marathiSearchIncludes(cust?.full_name, userSearch) ||
      (cust?.customer_code ?? "").toLowerCase().includes(q)
    );
  });

  const selectedLoan = loans.find((l) => l.id === selectedLoanId);

  const reportTypes = [
    ...(scope === "all"
      ? [{ value: "all_users_ledger", label: t.reports.allUsersLedger }]
      : [
          { value: "customer_ledger", label: t.reports.customerLedger },
          { value: "all_users_ledger", label: t.reports.allUsersLedger },
        ]),
    { value: "daily_collections", label: t.reports.dailyCollections },
    { value: "monthly_collections", label: t.reports.monthlyCollections },
    { value: "customer_wise", label: t.reports.customerWise },
    { value: "missed_collections", label: t.reports.missedCollections },
    { value: "outstanding_repayment", label: t.reports.outstandingRepayment },
    { value: "principal_disbursement", label: t.reports.principalDisbursement },
    { value: "preclosure_renewal", label: t.reports.preclosureRenewal },
  ];

  const activeReportType =
    scope === "all" && reportType === "customer_ledger" ? "all_users_ledger" : reportType;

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

  const handleSendToTelegram = async () => {
    setTgFeedback(null);
    setSendingTg(true);
    try {
      const res = await fetch("/api/telegram/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to,
          scope,
          loan_id: scope === "user" && selectedLoan ? selectedLoan.id : null,
          customer_id: scope === "user" && selectedLoan ? selectedLoan.customer_id : null,
          lang,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTgFeedback({ type: "err", text: data.message });
        return;
      }
      const tg = data.telegram;
      setTgFeedback({
        type: tg.status === "SENT" ? "ok" : "warn",
        text: tg.message,
      });
      loadTelegramStatus();
    } finally {
      setSendingTg(false);
    }
  };

  const handleSaveTelegramSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setTgFeedback(null);
    try {
      const res = await fetch("/api/telegram/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bot_token: botTokenInput.trim() || null,
          chat_id: chatIdInput.trim() || null,
          send_on_approval: true,
          is_active: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTgFeedback({ type: "err", text: data.message });
        return;
      }
      setTgFeedback({
        type: "ok",
        text: lang === "mr" ? "Telegram सेटिंग्ज जतन झाल्या." : "Telegram settings saved.",
      });
      setShowTgSettings(false);
      setBotTokenInput("");
      loadTelegramStatus();
    } finally {
      setSavingSettings(false);
    }
  };

  const isAdmin = profile?.role === "ADMIN";

  return (
    <AppShell>
      <div className="max-w-4xl space-y-5">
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
                    if (reportType === "customer_ledger") setReportType("all_users_ledger");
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
            <div className="space-y-1.5">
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
              <p className="text-[11px] text-slate-500">
                {lang === "mr"
                  ? "डीफॉल्ट: चालू महिन्याच्या १ तारखेपासून आजपर्यंत (तुम्ही तारखा बदलू शकता). ऑटो Telegram PDF मध्ये प्रत्येक ग्राहक स्वतंत्र पानावर (संपूर्ण चालू महिना) पाठवला जातो."
                  : "Default: 1st of current month to today (editable). Auto Telegram PDF sends the current month-to-date report with each user on a separate page."}
              </p>
            </div>

            {/* Download & Telegram Actions */}
            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <a href={`/api/reports/pdf?${queryParams.toString()}`} className="flex-1">
                <Button className="h-11 w-full gap-2 text-sm font-semibold">
                  <FileDown className="h-4 w-4" />
                  {t.common.downloadPdf} (A4)
                </Button>
              </a>
              <a href={`/api/reports/csv?${queryParams.toString()}`} className="flex-1">
                <Button variant="outline" className="h-11 w-full gap-2 text-sm font-semibold">
                  <FileSpreadsheet className="h-4 w-4" />
                  {t.common.exportCsv}
                </Button>
              </a>
              {isAdmin && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={sendingTg}
                  onClick={handleSendToTelegram}
                  className="h-11 flex-1 gap-2 text-sm font-semibold"
                >
                  <Send className="h-4 w-4" />
                  {sendingTg ? t.common.loading : t.reports.sendToTelegram}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Telegram Integration Status & Logs */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <CardTitle className="text-base">
                {lang === "mr" ? "Telegram दैनिक PDF सूचना" : "Telegram Daily PDF Notifications"}
              </CardTitle>
              {tgConfigured ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                  <CheckCircle2 className="h-3 w-3" />
                  {tgSource}
                </span>
              ) : (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                  {tgSource}
                </span>
              )}
            </div>
            {isAdmin && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowTgSettings(!showTgSettings)}
                className="h-8 gap-1 text-xs"
              >
                <Settings className="h-3.5 w-3.5" />
                {lang === "mr" ? "Bot सेटिंग्ज" : "Bot Config"}
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {tgFeedback && (
              <div
                className={`rounded-md border px-3 py-2 text-xs ${
                  tgFeedback.type === "ok"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : tgFeedback.type === "warn"
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : "border-rose-200 bg-rose-50 text-rose-800"
                }`}
              >
                {tgFeedback.text}
              </div>
            )}

            {isAdmin && showTgSettings && (
              <form
                onSubmit={handleSaveTelegramSettings}
                className="grid gap-3 rounded-lg border bg-slate-50 p-3 sm:grid-cols-2"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Bot Token ({lang === "mr" ? "ऐच्छिक जर Env/Vault मध्ये असेल" : "Optional if in Env/Vault"})
                  </label>
                  <Input
                    type="password"
                    value={botTokenInput}
                    onChange={(e) => setBotTokenInput(e.target.value)}
                    placeholder="123456:ABC-DEF..."
                    className="h-9 bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    Group / Chat ID
                  </label>
                  <Input
                    value={chatIdInput}
                    onChange={(e) => setChatIdInput(e.target.value)}
                    placeholder="-1001234567890"
                    className="h-9 bg-white text-xs"
                  />
                </div>
                <div className="flex gap-2 sm:col-span-2">
                  <Button type="submit" size="sm" disabled={savingSettings}>
                    {savingSettings ? t.common.loading : t.common.save}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowTgSettings(false)}
                  >
                    {t.common.cancel}
                  </Button>
                </div>
              </form>
            )}

            {tgLogs.length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === "mr"
                  ? "दैनिक वसुली मंजूर केल्यानंतर सर्व ग्राहकांचा रंगीत PDF अहवाल आपोआप Telegram वर पाठवला जाईल."
                  : "After daily collection approval, the colorful all-users PDF report is automatically sent to Telegram."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">{t.common.date}</th>
                      <th className="px-3 py-2">File</th>
                      <th className="px-3 py-2">{t.common.status}</th>
                      <th className="px-3 py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {tgLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-3 py-2">
                          {log.collection_date ? formatDateDDMMYYYY(log.collection_date) : "-"}
                        </td>
                        <td className="px-3 py-2 font-mono">{log.file_name ?? "-"}</td>
                        <td className="px-3 py-2">
                          <StatusBadge status={log.delivery_status} />
                          {log.error_message && (
                            <p className="mt-0.5 text-[10px] text-rose-700">{log.error_message}</p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {formatISTDateTime(log.sent_at ?? log.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

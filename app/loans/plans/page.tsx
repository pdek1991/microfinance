"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatINR } from "@/lib/calculations/money";
import type { LoanPlan, Profile } from "@/types/database";
import { Plus } from "lucide-react";

const PRESET_DURATIONS = [30, 45, 60] as const;

export default function LoanPlansPage() {
  const { lang, t } = useLanguage();
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [planCode, setPlanCode] = useState("");
  const [name, setName] = useState("");
  const [durationMode, setDurationMode] = useState<"30" | "45" | "60" | "custom">("45");
  const [customDays, setCustomDays] = useState("45");
  const [totalRepayment, setTotalRepayment] = useState("");
  const [principal, setPrincipal] = useState("");
  const [dailyOverride, setDailyOverride] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const [plansRes, meRes] = await Promise.all([
        fetch("/api/loan-plans"),
        fetch("/api/auth/me"),
      ]);
      if (plansRes.ok) {
        const data = await plansRes.json();
        setPlans(data.plans ?? []);
      }
      if (meRes.ok) {
        const me = await meRes.json();
        setProfile(me.profile);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const effectiveDays =
    durationMode === "custom" ? Number.parseInt(customDays, 10) || 0 : Number.parseInt(durationMode, 10);
  const totalNum = Number(totalRepayment) || 0;
  const computedDaily =
    effectiveDays > 0 && totalNum > 0 ? Math.round((totalNum / effectiveDays) * 100) / 100 : 0;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/loan-plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan_code: planCode,
        name,
        name_mr: name,
        duration_days: effectiveDays,
        total_contractual_repayment: Number(totalRepayment),
        principal_amount: principal ? Number(principal) : 0,
        daily_installment: dailyOverride ? Number(dailyOverride) : computedDaily,
        is_active: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        lang === "mr"
          ? `नवीन कर्ज योजना तयार झाली! ID: ${data.plan.plan_uid}`
          : `Loan plan created! Auto ID: ${data.plan.plan_uid}`,
    });
    setPlanCode("");
    setName("");
    setTotalRepayment("");
    setPrincipal("");
    setDailyOverride("");
    setShowCreate(false);
    loadPlans();
  };

  const toggleActive = async (plan: LoanPlan) => {
    const res = await fetch(`/api/loan-plans/${plan.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !plan.is_active }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr || data.message : data.message });
      return;
    }
    loadPlans();
  };

  const isAdmin = profile?.role === "ADMIN";

  return (
    <AppShell>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.loans.plansTitle}</h1>
            <p className="text-xs text-slate-500 sm:text-sm">
              {lang === "mr"
                ? "कालावधी (30/45/60 किंवा कस्टम दिवस), एकूण परतफेड, अद्वितीय नाव व कोडसह योजना तयार करा. कालावधीनुसार स्वयंचलित अल्फान्यूमेरिक ID दिला जातो."
                : "Create plans with duration (30, 45, 60 or custom days), total repayment, unique name & unique code. An alphanumeric ID is auto-assigned based on duration."}
            </p>
          </div>
          {isAdmin && (
            <Button onClick={() => setShowCreate(!showCreate)} className="h-10 gap-1.5">
              <Plus className="h-4 w-4" />
              {t.loans.createPlan}
            </Button>
          )}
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

        {isAdmin && showCreate && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t.loans.createPlan}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {lang === "mr" ? "योजनेचे अद्वितीय नाव *" : "Unique Plan Name *"}
                  </label>
                  <Input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. 45 Days Standard Plan"
                    className="h-10"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {lang === "mr" ? "अद्वितीय योजना कोड *" : "Unique Plan Code *"}
                  </label>
                  <Input
                    required
                    value={planCode}
                    onChange={(e) => setPlanCode(e.target.value.toUpperCase())}
                    placeholder="e.g. PLN45STD"
                    className="h-10 uppercase"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-semibold">
                    {t.loans.durationDays} *
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {PRESET_DURATIONS.map((d) => (
                      <Button
                        key={d}
                        type="button"
                        size="sm"
                        variant={durationMode === String(d) ? "default" : "outline"}
                        onClick={() => setDurationMode(String(d) as "30" | "45" | "60")}
                        className="h-10 px-4"
                      >
                        {d} {lang === "mr" ? "दिवस" : "Days"}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant={durationMode === "custom" ? "default" : "outline"}
                      onClick={() => setDurationMode("custom")}
                      className="h-10 px-4"
                    >
                      {lang === "mr" ? "कस्टम दिवस" : "Custom Days"}
                    </Button>
                    {durationMode === "custom" && (
                      <Input
                        type="number"
                        min="1"
                        max="3650"
                        required
                        value={customDays}
                        onChange={(e) => setCustomDays(e.target.value)}
                        placeholder="Days"
                        className="h-10 w-28"
                      />
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {t.loans.planIdAuto}: <strong className="font-mono">LP{effectiveDays || "N"}Dxxxx</strong>
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.loans.totalContractualRepayment} (₹) *
                  </label>
                  <Input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={totalRepayment}
                    onChange={(e) => setTotalRepayment(e.target.value)}
                    placeholder="e.g. 45000"
                    className="h-10"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {t.loans.originalPrincipal} (₹ {lang === "mr" ? "ऐच्छिक" : "Optional"})
                  </label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={principal}
                    onChange={(e) => setPrincipal(e.target.value)}
                    placeholder="e.g. 40000"
                    className="h-10"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-col gap-3 rounded-md bg-slate-50 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <span>
                      {t.loans.dailyInstallment}:{" "}
                      <strong>{formatINR(dailyOverride ? Number(dailyOverride) : computedDaily)}</strong> / day
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" className="h-10 flex-1 sm:flex-initial">
                      {t.common.save}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShowCreate(false)}
                      className="h-10"
                    >
                      {t.common.cancel}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Mobile Cards */}
        <div className="grid gap-3 md:hidden">
          {loading ? (
            <p className="text-sm text-slate-500">{t.common.loading}</p>
          ) : plans.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-sm text-slate-500">{t.common.noData}</CardContent>
            </Card>
          ) : (
            plans.map((p) => (
              <Card key={p.id}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold text-primary">
                        {p.plan_uid} • {p.plan_code}
                      </p>
                      <p className="text-base font-bold text-slate-900">{p.name}</p>
                    </div>
                    <StatusBadge status={p.is_active ? "ACTIVE" : "ARCHIVED"} />
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-md bg-slate-50 p-2 text-xs">
                    <div>
                      <span className="text-slate-500">{t.loans.durationDays}</span>
                      <p className="font-semibold">{p.duration_days}d</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{t.loans.dailyInstallment}</span>
                      <p className="font-semibold">{formatINR(p.daily_installment)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">{t.loans.totalContractualRepayment}</span>
                      <p className="font-bold text-primary">{formatINR(p.total_contractual_repayment)}</p>
                    </div>
                  </div>
                  {isAdmin && (
                    <Button size="sm" variant="outline" onClick={() => toggleActive(p)} className="w-full">
                      {p.is_active
                        ? lang === "mr"
                          ? "निष्क्रिय करा"
                          : "Disable"
                        : lang === "mr"
                        ? "सक्रिय करा"
                        : "Enable"}
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <Card className="hidden md:block">
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">{t.loans.planIdAuto}</th>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">{t.loans.plan}</th>
                  <th className="px-4 py-3">{t.loans.durationDays}</th>
                  <th className="px-4 py-3">{t.loans.dailyInstallment}</th>
                  <th className="px-4 py-3">{t.loans.totalContractualRepayment}</th>
                  <th className="px-4 py-3">{t.common.status}</th>
                  {isAdmin && <th className="px-4 py-3">{t.common.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : plans.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  plans.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-bold text-primary">
                        {p.plan_uid}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold">{p.plan_code}</td>
                      <td className="px-4 py-3 font-medium">{lang === "mr" ? p.name_mr : p.name}</td>
                      <td className="px-4 py-3">{p.duration_days}</td>
                      <td className="px-4 py-3">{formatINR(p.daily_installment)}</td>
                      <td className="px-4 py-3 font-bold text-primary">
                        {formatINR(p.total_contractual_repayment)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.is_active ? "ACTIVE" : "ARCHIVED"} />
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3">
                          <Button size="sm" variant="outline" onClick={() => toggleActive(p)}>
                            {p.is_active
                              ? lang === "mr"
                                ? "निष्क्रिय करा"
                                : "Disable"
                              : lang === "mr"
                              ? "सक्रिय करा"
                              : "Enable"}
                          </Button>
                        </td>
                      )}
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

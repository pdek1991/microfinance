"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatINR } from "@/lib/calculations/money";
import type { LoanPlan } from "@/types/database";
import { Plus } from "lucide-react";

export default function LoanPlansPage() {
  const { lang, t } = useLanguage();
  const [plans, setPlans] = useState<LoanPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [planCode, setPlanCode] = useState("");
  const [name, setName] = useState("");
  const [nameMr, setNameMr] = useState("");
  const [principal, setPrincipal] = useState("40000");
  const [daily, setDaily] = useState("1000");
  const [days, setDays] = useState("60");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/loan-plans");
      if (res.ok) {
        const data = await res.json();
        setPlans(data.plans ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/loan-plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan_code: planCode,
        name,
        name_mr: nameMr,
        principal_amount: Number(principal),
        daily_installment: Number(daily),
        duration_days: Number.parseInt(days, 10),
        is_active: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text: lang === "mr" ? "नवीन कर्ज योजना तयार झाली." : "Loan plan created.",
    });
    setPlanCode("");
    setName("");
    setNameMr("");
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
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    loadPlans();
  };

  const computedTotal = (Number(daily) || 0) * (Number.parseInt(days, 10) || 0);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.loans.plansTitle}</h1>
            <p className="text-sm text-slate-500">
              {lang === "mr"
                ? "योजनेत बदल केल्यास केवळ नवीन कर्जांवर लागू होतात; जुन्या कर्जांची मूळ स्नॅपशॉट मूल्ये सुरक्षित राहतात."
                : "Updating or disabling a plan applies only to future loans; existing loan snapshots remain immutable."}
            </p>
          </div>
          <Button onClick={() => setShowCreate(!showCreate)} className="gap-1.5">
            <Plus className="h-4 w-4" />
            {t.loans.createPlan}
          </Button>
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

        {showCreate && (
          <Card>
            <CardHeader>
              <CardTitle>{t.loans.createPlan}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Plan Code *</label>
                  <Input
                    required
                    value={planCode}
                    onChange={(e) => setPlanCode(e.target.value)}
                    placeholder="PLAN-50K-50D"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Name (English) *</label>
                  <Input required value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">नाव (मराठी) *</label>
                  <Input required value={nameMr} onChange={(e) => setNameMr(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.originalPrincipal} *</label>
                  <Input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={principal}
                    onChange={(e) => setPrincipal(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.dailyInstallment} *</label>
                  <Input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={daily}
                    onChange={(e) => setDaily(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.loans.durationDays} *</label>
                  <Input
                    type="number"
                    min="1"
                    required
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                  />
                </div>
                <div className="md:col-span-3 flex items-center justify-between rounded-md bg-slate-50 px-4 py-2 text-sm">
                  <span>
                    {t.loans.totalContractualRepayment}: <strong>{formatINR(computedTotal)}</strong>
                  </span>
                  <div className="flex gap-2">
                    <Button type="submit">{t.common.save}</Button>
                    <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                      {t.common.cancel}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">{t.loans.plan}</th>
                  <th className="px-4 py-3">{t.loans.originalPrincipal}</th>
                  <th className="px-4 py-3">{t.loans.dailyInstallment}</th>
                  <th className="px-4 py-3">{t.loans.durationDays}</th>
                  <th className="px-4 py-3">{t.loans.totalContractualRepayment}</th>
                  <th className="px-4 py-3">{t.common.status}</th>
                  <th className="px-4 py-3">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : (
                  plans.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold">{p.plan_code}</td>
                      <td className="px-4 py-3 font-medium">{lang === "mr" ? p.name_mr : p.name}</td>
                      <td className="px-4 py-3">{formatINR(p.principal_amount)}</td>
                      <td className="px-4 py-3">{formatINR(p.daily_installment)}</td>
                      <td className="px-4 py-3">{p.duration_days}</td>
                      <td className="px-4 py-3 font-bold text-primary">
                        {formatINR(p.total_contractual_repayment)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.is_active ? "ACTIVE" : "ARCHIVED"} />
                      </td>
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

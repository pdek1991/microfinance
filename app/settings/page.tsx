"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function SettingsPage() {
  const { lang, t } = useLanguage();
  const [nameMr, setNameMr] = useState("मायक्रोफायनान्स दैनिक वसुली नोंदवही");
  const [nameEn, setNameEn] = useState("Microfinance Daily Collection Ledger");
  const [directSinglePay, setDirectSinglePay] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        for (const s of data?.settings ?? []) {
          if (s.setting_key === "company_profile") {
            setNameMr(s.setting_value.name_mr ?? nameMr);
            setNameEn(s.setting_value.name_en ?? nameEn);
          }
          if (s.setting_key === "telegram_direct_single_pay") {
            setDirectSinglePay(Boolean(s.setting_value.enabled));
          }
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company_profile: { name_mr: nameMr, name_en: nameEn },
        telegram_direct_single_pay: { enabled: directSinglePay },
      }),
    });
    if (res.ok) {
      setSavedMsg(lang === "mr" ? "सेटिंग्ज यशस्वीरीत्या जतन केल्या." : "Settings saved successfully.");
    }
  };

  return (
    <AppShell>
      <div className="space-y-6 max-w-2xl">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.settings.title}</h1>
          <p className="text-sm text-slate-500">{t.settings.subtitle}</p>
        </div>

        {savedMsg && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {savedMsg}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{t.settings.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium">{t.settings.companyNameMr}</label>
                <Input value={nameMr} onChange={(e) => setNameMr(e.target.value)} required />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">{t.settings.companyNameEn}</label>
                <Input value={nameEn} onChange={(e) => setNameEn(e.target.value)} required />
              </div>
              <div className="rounded-md border bg-slate-50 p-3">
                <label className="flex items-start gap-2.5 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={directSinglePay}
                    onChange={(e) => setDirectSinglePay(e.target.checked)}
                  />
                  <span>
                    {t.settings.directSinglePay}
                    <p className="mt-0.5 text-xs font-normal text-slate-600">
                      {t.settings.directSinglePayDesc}
                    </p>
                  </span>
                </label>
              </div>
              <Button type="submit">{t.common.save}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

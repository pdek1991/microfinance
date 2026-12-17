"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/lib/i18n/context";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Landmark } from "lucide-react";

export default function LoginPage() {
  const { lang, t } = useLanguage();
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(lang === "mr" ? data.message_mr || data.message : data.message);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <header className="flex items-center justify-between border-b bg-white px-4 py-3 shadow-sm sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">{t.appName}</h1>
            <p className="text-[11px] text-slate-500">{t.appTagline}</p>
          </div>
        </div>
        <LanguageSwitcher />
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-md shadow-md">
          <CardHeader>
            <CardTitle className="text-xl">
              {lang === "mr" ? "प्रणालीमध्ये लॉगिन करा" : "Sign In"}
            </CardTitle>
            <CardDescription>
              {lang === "mr"
                ? "तुमचे वापरकर्ता नाव (Username) आणि पासवर्ड प्रविष्ट करा."
                : "Enter your username or email and password to continue."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  {lang === "mr" ? "वापरकर्ता नाव / ईमेल" : "Username or Email"}
                </label>
                <Input
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={lang === "mr" ? "वापरकर्ता नाव टाका" : "Enter username"}
                  className="h-11 text-base"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  {lang === "mr" ? "पासवर्ड" : "Password"}
                </label>
                <Input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-11 text-base"
                />
              </div>

              {errorMsg && (
                <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
                  {errorMsg}
                </div>
              )}

              <Button type="submit" className="h-11 w-full text-base font-semibold" disabled={loading}>
                {loading ? t.common.loading : t.nav.login}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

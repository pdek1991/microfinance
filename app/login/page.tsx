"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/lib/i18n/context";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Landmark } from "lucide-react";

export default function LoginPage() {
  const { lang, t } = useLanguage();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);

    try {
      const supabase = createClient();
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.push("/dashboard");
        router.refresh();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName || email.split("@")[0] },
          },
        });
        if (error) throw error;
        if (data.session) {
          router.push("/dashboard");
          router.refresh();
        } else {
          setInfoMsg(
            lang === "mr"
              ? "खाते तयार झाले आहे. कृपया ईमेल पडताळणी करा किंवा लॉगिन करा."
              : "Account created. Please check your email for verification or sign in."
          );
          setMode("signin");
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <header className="flex items-center justify-between border-b bg-white px-6 py-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">{t.appName}</h1>
            <p className="text-xs text-slate-500">{t.appTagline}</p>
          </div>
        </div>
        {/* Top-Right Language Switcher Tab */}
        <LanguageSwitcher />
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-md shadow-md">
          <CardHeader>
            <CardTitle className="text-xl">
              {mode === "signin"
                ? lang === "mr"
                  ? "प्रणालीमध्ये लॉगिन करा"
                  : "Sign in to Microfinance Ledger"
                : lang === "mr"
                ? "नवीन ऑपरेटर खाते तयार करा"
                : "Create Operator Account"}
            </CardTitle>
            <CardDescription>
              {lang === "mr"
                ? "प्रथम नोंदणीकृत प्रशासक (किंवा ADMIN_BOOTSTRAP_EMAIL) स्वयंचलित ADMIN बनतो."
                : "First registered user (or ADMIN_BOOTSTRAP_EMAIL) becomes ADMIN automatically."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "signup" && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.customers.fullName}
                  </label>
                  <Input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={lang === "mr" ? "उदा. राहुल देशमुख" : "e.g. Rahul Deshmukh"}
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {lang === "mr" ? "ईमेल पत्ता" : "Email Address"}
                </label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@company.com"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {lang === "mr" ? "पासवर्ड" : "Password"}
                </label>
                <Input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>

              {errorMsg && (
                <div className="rounded-md border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}
              {infoMsg && (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-700">
                  {infoMsg}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={loading}>
                {loading
                  ? t.common.loading
                  : mode === "signin"
                  ? t.nav.login
                  : lang === "mr"
                  ? "खाते तयार करा"
                  : "Create Account"}
              </Button>
            </form>

            <div className="mt-4 text-center text-xs text-slate-600">
              {mode === "signin" ? (
                <button
                  type="button"
                  onClick={() => setMode("signup")}
                  className="font-medium text-primary hover:underline"
                >
                  {lang === "mr"
                    ? "नवीन खाते तयार करायचे आहे? साइन अप करा"
                    : "Need an account? Sign up"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setMode("signin")}
                  className="font-medium text-primary hover:underline"
                >
                  {lang === "mr"
                    ? "आधीच खाते आहे? लॉगिन करा"
                    : "Already have an account? Sign in"}
                </button>
              )}
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

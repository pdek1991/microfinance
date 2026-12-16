"use client";

import React from "react";
import { Globe } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";

export function LanguageSwitcher({ className }: { className?: string }) {
  const { lang, setLang, t } = useLanguage();

  return (
    <div
      role="tablist"
      aria-label={t.languageSwitch.label}
      className={cn(
        "inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 shadow-sm",
        className
      )}
    >
      <span className="hidden items-center px-2 text-xs text-slate-500 sm:inline-flex">
        <Globe className="mr-1 h-3.5 w-3.5" />
      </span>
      <button
        type="button"
        role="tab"
        aria-selected={lang === "mr"}
        onClick={() => setLang("mr")}
        className={cn(
          "rounded-md px-3 py-1 text-xs font-semibold transition-all",
          lang === "mr"
            ? "bg-primary text-white shadow-sm"
            : "text-slate-600 hover:text-slate-900"
        )}
      >
        {t.languageSwitch.mr}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={lang === "en"}
        onClick={() => setLang("en")}
        className={cn(
          "rounded-md px-3 py-1 text-xs font-semibold transition-all",
          lang === "en"
            ? "bg-primary text-white shadow-sm"
            : "text-slate-600 hover:text-slate-900"
        )}
      >
        {t.languageSwitch.en}
      </button>
    </div>
  );
}

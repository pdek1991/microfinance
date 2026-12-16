"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import type { AppLanguage, TranslationDictionary } from "./types";
import { mr } from "./mr";
import { en } from "./en";

interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  t: TranslationDictionary;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: "mr",
  setLang: () => {},
  t: mr,
});

const STORAGE_KEY = "mf_lang";

export function LanguageProvider({
  children,
  initialLang = "mr",
}: {
  children: React.ReactNode;
  initialLang?: AppLanguage;
}) {
  const [lang, setLangState] = useState<AppLanguage>(initialLang);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "en" || saved === "mr") {
        setLangState(saved);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setLang = (next: AppLanguage) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      document.cookie = `mf_lang=${next}; path=/; max-age=31536000; SameSite=Lax`;
      document.documentElement.lang = next === "mr" ? "mr" : "en";
    } catch {
      // Ignore cookie/storage errors
    }
  };

  const t = lang === "en" ? en : mr;

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}

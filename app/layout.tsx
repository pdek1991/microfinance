import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Noto_Sans_Devanagari, Inter } from "next/font/google";
import { LanguageProvider } from "@/lib/i18n/context";
import { AuthProvider } from "@/components/AuthProvider";
import { getOptionalProfile } from "@/lib/auth/optional-actor";
import type { AppLanguage } from "@/lib/i18n/types";
import "./globals.css";

const notoDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-devanagari",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "मायक्रोफायनान्स नोंदवही | Microfinance Ledger",
  description:
    "Mobile-friendly digital microfinance loan & daily collection register with Marathi/English UI and A4 PDF reports.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [cookieStore, initialProfile] = await Promise.all([
    cookies(),
    getOptionalProfile(),
  ]);
  const langCookie = cookieStore.get("mf_lang")?.value;
  const initialLang: AppLanguage = langCookie === "en" ? "en" : "mr";

  return (
    <html lang={initialLang} className={`${notoDevanagari.variable} ${inter.variable}`}>
      <body className="font-sans antialiased overflow-x-hidden">
        <AuthProvider initialProfile={initialProfile}>
          <LanguageProvider initialLang={initialLang}>{children}</LanguageProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

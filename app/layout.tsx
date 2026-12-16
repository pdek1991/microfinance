import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Noto_Sans_Devanagari, Inter } from "next/font/google";
import { LanguageProvider } from "@/lib/i18n/context";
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
    "Auditable digital microfinance loan & daily collection register with Marathi/English UI, Telegram group workflow, and A4 PDF reports.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const langCookie = cookieStore.get("mf_lang")?.value;
  const initialLang: AppLanguage = langCookie === "en" ? "en" : "mr";

  return (
    <html lang={initialLang} className={`${notoDevanagari.variable} ${inter.variable}`}>
      <body className="font-sans antialiased">
        <LanguageProvider initialLang={initialLang}>{children}</LanguageProvider>
      </body>
    </html>
  );
}

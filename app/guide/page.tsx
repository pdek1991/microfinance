"use client";

import React from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ShieldAlert } from "lucide-react";

export default function UserGuidePage() {
  const { lang, t } = useLanguage();
  const { profile, loading } = useAuth();

  if (!loading && profile && profile.role !== "ADMIN") {
    return (
      <AppShell>
        <Card className="border-rose-200 bg-rose-50 max-w-lg">
          <CardContent className="flex items-center gap-3 p-5 text-sm text-rose-800">
            <ShieldAlert className="h-5 w-5 shrink-0" />
            <span>
              {lang === "mr"
                ? "ही मार्गदर्शिका केवळ Admin साठी उपलब्ध आहे."
                : "This User Guide is restricted to Admin users only."}
            </span>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-4 max-w-5xl">
        <div className="page-sticky-header">
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t.guide.title}</h1>
          <p className="text-xs text-slate-500 sm:text-sm">{t.guide.subtitle}</p>
        </div>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr"
                ? "१. कर्ज दिनांक, दैनिक वसुली सुरू दिनांक व शेवटचे कर्ज नियम"
                : "1. Loan Disbursement Date, Collection Start Rule & Latest-Loan-Only"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>{lang === "mr" ? "1 दिवसाचा नियम:" : "1-Day Rule:"}</strong>{" "}
                {lang === "mr"
                  ? "PDF मधील दिनांक हा कर्ज दिलेला दिनांक (Disbursement Date) आहे. दैनिक वसुली त्याच्या पुढच्या दिवसापासून (दिनांक + 1 दिवस) सुरू होते."
                  : "The PDF date is the loan disbursement date. Daily collection starts the next calendar day (disbursement date + 1 day)."}
              </li>
              <li>
                <strong>{lang === "mr" ? "फक्त शेवटचे कर्ज गणनेत:" : "Latest Loan Only:"}</strong>{" "}
                {lang === "mr"
                  ? "ग्राहकाने नवीन कर्ज टर्म (Term #2+) घेतल्यावर फक्त शेवटचे कर्जच एकूण हिशोबात धरले जाते. आधीची बंद कर्जे फक्त इतिहासासाठी (History Only) राहतात."
                  : "When a customer starts a new term, only their latest non-cancelled loan participates in totals and reconciliation. Earlier closed loans stay History Only."}
              </li>
              <li>
                <strong>{lang === "mr" ? "पुष्टी पान (Confirm Screen):" : "Mandatory Confirmation:"}</strong>{" "}
                {lang === "mr"
                  ? "कोणताही बदल (नाव, तारीख, रक्कम, मुदतपूर्व बंद, नवीन टर्म किंवा हटवणे) करण्यापूर्वी जुने-नवीन मूल्ये आणि एकूण टोटल्सवरील परिणाम दाखवून पुष्टी घेतली जाते."
                  : "Every edit, date shift, pre-closure, new loan term, deletion, or bulk import shows a confirmation screen with exact before/after values and disclaimers."}
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr"
                ? "२. PDF तारीख जुळणी (PDF Reconciliation — फक्त ≤ 1 दिवसाचा फरक)"
                : "2. PDF Date Reconciliation & Strict Protection (> 1 Day)"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                {lang === "mr"
                  ? "PDF Sync / Reconciliation पानावर PDF व डेटाबेस यांची संपूर्ण तुलना दिसते: Eligible (≤1d), Manual Review (>1d), Already Correct, Missing in PDF, Missing in DB, आणि Ambiguous."
                  : "Open PDF Sync (/reconciliation) to compare the PDF against the database: Eligible (≤1d), Protected Manual Review (>1d), Already Correct, Missing in PDF, Missing in DB, and Ambiguous."}
              </li>
              <li>
                {lang === "mr"
                  ? "ज्या कर्जांचा फरक फक्त 1 दिवस किंवा कमी आहे, तीच कर्जे पुष्टीनंतर आपोआप सुधारली जातात. वेळापत्रक, शेवटची तारीख व बाकी रकमा पुन्हा मोजल्या जातात."
                  : "Only loans with a date difference of 1 day or less are automatically updated after confirmation. Schedules, maturity dates, and running balances are recalculated."}
              </li>
              <li>
                {lang === "mr"
                  ? "1 दिवसापेक्षा जास्त फरक असलेली कर्जे (उदा. Term #2 नूतनीकरण) पूर्णपणे सुरक्षित राहतात — त्यात कोणताही स्वयंचलित बदल होत नाही."
                  : "Loans with > 1 day difference are strictly protected — never auto-modified, closed, renewed, or merged. Handle them manually via Pre-Closure / New Loan."}
              </li>
              <li>
                {lang === "mr"
                  ? "मूळ पेमेंट इतिहास कधीही पुसला जात नाही किंवा खोट्या पेमेंट नोंदी तयार होत नाहीत. नवीन तारखेच्या आधीचे कोणतेही पेमेंट असल्यास ते डिलीट न करता रिव्ह्यूसाठी हायलाइट केले जाते."
                  : "Genuine payment history is strictly preserved (never erased or fabricated). Any payment falling before the shifted start date is flagged for review instead of deleted."}
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr"
                ? "३. मराठी नाव एकत्रीकरण व दुबार ग्राहक प्रतिबंध"
                : "3. Marathi Customer Name Normalization & Fuzzy Matching"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                {lang === "mr"
                  ? "अ‍ॅपमध्ये सर्वत्र (शोध, नवीन ग्राहक, संपादन, बल्क इम्पोर्ट व PDF जुळणी) मराठी Unicode व उच्चारानुसार नाव जुळणी वापरली जाते."
                  : "Marathi Unicode and phonetic normalization applies everywhere: search, single create, rename, bulk import, and PDF reconciliation."}
              </li>
              <li>
                {lang === "mr"
                  ? "समान ग्राहकांची उदाहरणे: मयूर पंडित = मयुर पंडित, सतिश दळवी = सतीष दळवी, कृष्णा राऊत = कृष्णा राउत, कपील रणदीवे = कपिल रणदिवे."
                  : "Examples automatically matched: मयूर पंडित = मयुर पंडित, सतिश दळवी = सतीष दळवी, कृष्णा राऊत = कृष्णा राउत."}
              </li>
              <li>
                {lang === "mr"
                  ? "खात्रीशीर (High Confidence) जुळणी असल्यास मूळ Customer ID कायम ठेवला जातो. शंका असल्यास (Uncertain) पुष्टी विचारली जाते; पूर्णपणे वेगळ्या नावांना कधीही एकत्र केले जात नाही."
                  : "High-confidence matches reuse the original Customer ID. Uncertain matches prompt for confirmation. Genuinely different names (e.g., Ganesh Chavan vs Ganesh Panchal) are never merged."}
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr"
                ? "४. बल्क इम्पोर्ट (CSV), मुदतपूर्व बंद (Pre-Closure) व नवीन टर्म"
                : "4. Bulk Import, Duplicate Handling, Pre-Closure & Renewal"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                {lang === "mr"
                  ? "बल्क प्रक्रिया (/bulk-process) मध्ये CSV पेस्ट करा. फॉरमॅट: name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection,recovery_amount,mobile,address,notes."
                  : "Paste CSV data in Bulk Process (/bulk-process). Format: name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection,recovery_amount,mobile,address,notes."}
              </li>
              <li>
                {lang === "mr"
                  ? "मागील तारखेची कर्जे असल्यास आजपर्यंतचे हप्ते Paid करायचे की Pending ठेवायचे ते विचारले जाते."
                  : "Back-dated rows prompt whether to mark daily collections Paid till today or leave them Pending."}
              </li>
              <li>
                {lang === "mr"
                  ? "दुबार सक्रिय ग्राहक आढळल्यास तो वगळा (Skip) किंवा बंद दिनांक निवडून जुने कर्ज पूर्ण रक्कम जमा करून बंद करा (त्या तारखेचा हप्ता धरून) आणि नवीन कर्ज वेगळ्या योजनेत सुरू करा."
                  : "Duplicate active customers can be skipped or pre-closed on a selected closure date (closure-date installment included in full closure amount) and immediately renewed with a new loan type/duration."}
              </li>
              <li>
                {lang === "mr"
                  ? "प्रत्येक बल्क ऑपरेशनमध्ये प्रत्येक ग्राहकासाठी स्वतंत्र ऑडिट नोंद (Batch ID सह) जतन केली जाते."
                  : "Every affected customer and loan in a bulk batch gets its own detailed audit log record tagged with the batch ID."}
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr"
                ? "५. डॅशबोर्ड ट्रेंड (Pie Chart), ऑडिट CSV व मोबाईल नेव्हिगेशन"
                : "5. Dashboard Trend Pie Charts, Audit Export & Mobile Sticky Menus"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                {lang === "mr"
                  ? "डॅशबोर्डवरील 'Mark Paid From Start Date' हे एकवेळचे बटन काढले आहे."
                  : "The one-time 'Mark Paid From Start Date' button has been removed from the Dashboard."}
              </li>
              <li>
                {lang === "mr"
                  ? "Daily Collection Trend आता शेवटची तारीख सर्वात वर दाखवतो (डिफॉल्ट ७ दिवस, तारीख बदलता येते). कमी वसुली असल्यास लाल Pie Chart दिसतो व त्यावर माउस नेल्यास/टॅप केल्यास बाकी ग्राहकांची नावे दिसतात."
                  : "Daily Collection Trend defaults to the latest 7 days with the newest date at the top, showing compact pie charts (red when below expected). Hover or tap a day to see pending customer names."}
              </li>
              <li>
                {lang === "mr"
                  ? "Audit Logs मध्ये ग्राहक, Batch ID, तारीख किंवा कृतीनुसार फिल्टर करून संपूर्ण बल्क तपशिलासह CSV डाउनलोड करता येते."
                  : "Audit Logs support filtering by customer, batch ID, action, and date range, with full CSV export of every individual bulk/reconciliation row."}
              </li>
              <li>
                {lang === "mr"
                  ? "सर्व पानांचे हेडर, मेनू बार आणि टेबल हेडर स्थिर (Sticky) आहेत; टेबलमध्ये प्रत्येक ओळ व रकान्याभोवती हलक्या बॉर्डर व वेगळा रंग वापरला आहे."
                  : "Page headers, mobile top/bottom icon bars, and table headers stay sticky while scrolling, with subtle row/column borders and zebra striping for readability."}
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

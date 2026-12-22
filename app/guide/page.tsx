"use client";

import React from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ShieldAlert } from "lucide-react";

const SAMPLE_CSV = `name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection,recovery_amount,mobile,address,notes
सुरेश पाटील,2026-12-19,2026-12-20,20000,60,500,30000,9876543210,पुणे,नवीन ग्राहक
कैलास दास,2026-12-20,2026-12-21,40000,60,1000,60000,,,Term 2
महेश जाधव,2026-12-22,,30000,50,900,,9822001122,नाशिक,Auto तारीख व येणे रक्कम`;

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
          <p className="text-xs text-slate-500 sm:text-sm">
            {lang === "mr"
              ? "कोणत्याही नवीन वापरकर्त्याला सहज वापरता येईल अशी सोपी मराठी मार्गदर्शिका."
              : "Simple step-by-step guide so any new user can operate every menu with ease."}
          </p>
        </div>

        {/* 1. Menu Overview */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr" ? "१. प्रत्येक मेनूचा सोपा वापर" : "1. How to Use Each Menu"}
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr>
                  <th className="px-3 py-2">{lang === "mr" ? "मेनू" : "Menu"}</th>
                  <th className="px-3 py-2">{lang === "mr" ? "काय करायचे?" : "What You Can Do"}</th>
                </tr>
              </thead>
              <tbody>
                <tr><td className="px-3 py-2 font-bold">डॅशबोर्ड (Dashboard)</td><td className="px-3 py-2">{lang === "mr" ? "सक्रिय कर्जे, वितरित मुद्दल, एकूण जमा व बाकी पहा. खाली Daily Collection Trend मध्ये शेवटची तारीख सर्वात वर लाल/हिरव्या Pie Chart मध्ये दिसते — बाकी ग्राहकांची नावे पाहण्यासाठी त्यावर क्लिक किंवा माउस न्या." : "View active loans, disbursed, received, and pending totals. Daily Collection Trend shows the latest 7 days as pie charts (red = short); hover or tap to see pending names."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">दैनिक वसुली (Daily Collection)</td><td className="px-3 py-2">{lang === "mr" ? "दररोजची जमा रक्कम तपासा, बदल करा किंवा पैसे न आल्यास 0 (अप्राप्त) करा आणि शेवटी मंजूर (Approve) करा." : "Review daily expected amounts, edit any entry or mark 0 (Not Received), and click Approve Daily Collection."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">ग्राहक (Customers)</td><td className="px-3 py-2">{lang === "mr" ? "नवीन ग्राहक जोडा, Edit मधून नाव/मोबाईल/पत्ता/तारीख/रक्कम सर्व बदला, कर्ज बंद (Preclose) करा, नवीन Term सुरू करा किंवा कर्ज नसलेला ग्राहक Delete करा." : "Add customers, edit any profile/loan detail, preclose loans, start new Term #2+ loans, or delete untagged users."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">कर्जे (Loans)</td><td className="px-3 py-2">{lang === "mr" ? "डिफॉल्टने प्रत्येक ग्राहकाचे फक्त चालू (शेवटचे) कर्ज दिसते. 'मागील टर्म्स दाखवा' वर क्लिक करून बंद कर्जांचा इतिहास पाहता येतो." : "Shows only each customer's current loan term by default. Toggle 'Show History Terms' to view previous closed loans."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">कर्ज योजना (Loan Plans)</td><td className="px-3 py-2">{lang === "mr" ? "30, 45, 60 किंवा इतर दिवसांच्या योजना पहा व तयार करा. Custom योजना निवडून नवीन कर्ज जोडल्यास योजना आपोआप जतन होते व पुढे पुन्हा वापरता येते." : "Manage 30/45/60/custom day plans. Selecting Custom Plan auto-creates & saves the new plan permanently for future reuse."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">कॅलेंडर (Calendar)</td><td className="px-3 py-2">{lang === "mr" ? "प्रत्येक तारखेला दैनिक वसुली सुरू झालेल्या कर्जांची संख्या, जमा रक्कम आणि त्या दिवशी मुदतपूर्व बंद (Preclose) झालेली कर्जे व त्यांची रक्कम दिसते." : "Displays daily collection start-date records, received counts, totals, and preclosure settlement amounts on closure dates."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">अहवाल व PDF (Reports)</td><td className="px-3 py-2">{lang === "mr" ? "निवडलेल्या तारखांसाठी सर्व ग्राहक किंवा एका ग्राहकाचा PDF व CSV अहवाल डाउनलोड करा." : "Download A4 PDF and Excel-ready CSV reports for all users or any selected customer."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">बल्क प्रक्रिया (Bulk Process)</td><td className="px-3 py-2">{lang === "mr" ? "CSV डेटा पेस्ट करून एकाच वेळी अनेक नवीन कर्जे जोडा किंवा जुने कर्ज बंद करून Term #2 सुरू करा." : "Paste CSV data to bulk-import new loans, auto-create missing plans, and renew existing customers."}</td></tr>
                <tr><td className="px-3 py-2 font-bold">ऑडिट नोंदी (Audit Logs)</td><td className="px-3 py-2">{lang === "mr" ? "प्रत्येक बदलाची नोंद सोप्या भाषेत दिसते. कोणत्याही ओळीवर (किंवा Bulk Batch वर) क्लिक केल्यास संपूर्ण प्रीव्ह्यू पान उघडते. वरून CSV देखील डाउनलोड करता येते." : "Simple human-readable activity logs. Click any row (or bulk batch) to open a preview-style detail modal, or click Export CSV."}</td></tr>
              </tbody>
            </table>
          </CardContent>
        </Card>

        {/* 2. Important Rules */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr" ? "२. तीन अत्यंत महत्वाचे नियम" : "2. Three Important Rules"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>1 दिवसाचा फरक नियम:</strong> कर्ज ज्या दिवशी दिले (उदा. <code>20/12/2026</code>), दैनिक वसुली त्याच्या <strong>पुढच्या दिवसापासून</strong> (<code>21/12/2026</code>) सुरू होते. 60 दिवसांची शेवटची तारीख वसुली सुरू दिनांकापासून 60 वा दिवस असतो (उदा. <code>21/12/2026 + 59 दिवस = 18/02/2027</code>).
              </li>
              <li>
                <strong>फक्त चालू (शेवटचे) कर्ज गणनेत:</strong> ग्राहकाने Term #2 घेतल्यावर जुने कर्ज फक्त इतिहासासाठी राहते व एकूण हिशोबात (Dashboard टोटल्स) धरले जात नाही.
              </li>
              <li>
                <strong>मराठी नाव ओळख:</strong> <code>मयूर पंडित = मयुर पंडित</code>, <code>सतिश दळवी = सतीष दळवी</code>, <code>कृष्णा राऊत = कृष्णा राउत</code> — अ‍ॅप लहान स्पेलिंग फरक आपोआप ओळखते आणि दुबार ग्राहक तयार होऊ देत नाही.
              </li>
            </ul>
          </CardContent>
        </Card>

        {/* 3. Edit / Preclose / New Loan */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              {lang === "mr"
                ? "३. बदल करणे, मुदतपूर्व बंद (Preclose) व नवीन कर्ज (Term #2)"
                : "3. Editing, Pre-Closure & Starting Term #2"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>माहिती/तारीख बदलणे:</strong> ग्राहक किंवा कर्जे मेनूमधून <strong>Edit</strong> दाबा. दैनिक वसुली तारीख बदलल्यास अ‍ॅप विचारेल की नवीन तारखेपासून आजपर्यंत जमा (Paid) नोंदवायचे का. शेवटी <strong>Confirm</strong> स्क्रीनवर जुने-नवीन टोटल्स तपासून जतन करा.</li>
              <li><strong>मुदतपूर्व बंद (Preclose):</strong> Edit मधील <strong>Preclose Loan</strong> टॅबवर जा. बंद दिनांक निवडा (त्या दिनांकाचा हप्ता धरून संपूर्ण बाकी रक्कम बंद रकमेत समाविष्ट असते). त्यानंतरचे पुढील जुने हप्ते आपोआप रद्द होतात जेणेकरून दुबार नोंदी येत नाहीत.</li>
              <li><strong>नवीन कर्ज टर्म:</strong> बंद करताच तिथूनच <strong>New Loan (Term #2)</strong> टॅबमधून वेगळी योजना किंवा Custom योजना निवडून नवीन कर्ज सुरू करता येते.</li>
            </ul>
          </CardContent>
        </Card>

        {/* 4. Bulk Process CSV Guide in Marathi */}
        <Card className="border-2 border-primary/30 bg-sky-50/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-base text-primary">
              {lang === "mr"
                ? "४. बल्क प्रक्रिया (Bulk Process) — CSV फॉरमॅट व सविस्तर सूचना"
                : "4. Bulk Process — CSV Format & Step-by-Step Guide (Marathi)"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-slate-800 leading-relaxed">
            <p className="font-semibold">CSV फॉरमॅट (पहिली ओळ नेहमी अशीच ठेवा):</p>
            <pre className="overflow-x-auto rounded-md border bg-white p-3 font-mono text-xs text-slate-900">
{SAMPLE_CSV}
            </pre>

            <div className="overflow-x-auto rounded-md border bg-white">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    <th className="px-3 py-2">रकाना (Column)</th>
                    <th className="px-3 py-2">आवश्यक?</th>
                    <th className="px-3 py-2">काय भरावे?</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td className="px-3 py-1.5 font-mono">name</td><td className="px-3 py-1.5 font-bold text-rose-700">होय</td><td className="px-3 py-1.5">ग्राहकाचे पूर्ण नाव (मराठी/इंग्रजी).</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">loan_start_date</td><td className="px-3 py-1.5">कोणतीही एक तारीख</td><td className="px-3 py-1.5">कर्ज दिलेला दिनांक (<code>YYYY-MM-DD</code> किंवा <code>DD/MM/YYYY</code>).</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">daily_collection_start_date</td><td className="px-3 py-1.5">कोणतीही एक तारीख</td><td className="px-3 py-1.5">दैनिक वसुली सुरू दिनांक (रिकामा ठेवल्यास +1 दिवस आपोआप येतो).</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">loan_amount</td><td className="px-3 py-1.5 font-bold text-rose-700">होय</td><td className="px-3 py-1.5">दिलेले मुद्दल (उदा. <code>20000</code>, <code>40000</code>).</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">loan_tenure</td><td className="px-3 py-1.5 font-bold text-rose-700">होय</td><td className="px-3 py-1.5">एकूण दिवस (उदा. <code>30</code>, <code>45</code>, <code>50</code>, <code>60</code>).</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">per_day_collection</td><td className="px-3 py-1.5 font-bold text-rose-700">होय</td><td className="px-3 py-1.5">दैनिक हप्ता (उदा. <code>500</code>, <code>900</code>, <code>1000</code>).</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">recovery_amount</td><td className="px-3 py-1.5 text-slate-500">ऐच्छिक</td><td className="px-3 py-1.5">रिकामा ठेवल्यास <strong>दैनिक हप्ता × दिवस</strong> आपोआप मोजले जाईल.</td></tr>
                  <tr><td className="px-3 py-1.5 font-mono">mobile, address, notes</td><td className="px-3 py-1.5 text-slate-500">ऐच्छिक</td><td className="px-3 py-1.5">अतिरिक्त माहिती असल्यास भरा, नाहीतर रिकामे ठेवा.</td></tr>
                </tbody>
              </table>
            </div>

            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <p className="font-bold">बल्क अपलोड कसे करावे (महत्वाच्या पायऱ्या):</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li><strong>बल्क प्रक्रिया</strong> मेनू उघडा → CSV बॉक्समध्ये पेस्ट करा → <strong>डेटा तपासा व प्रीव्ह्यू पहा</strong> दाबा.</li>
                <li>कोणत्याही ओळीत चूक असल्यास लाल रंगात कारण दिसेल; ती ओळ दुरुस्त करा.</li>
                <li>जर जुळी/नवीन <strong>कर्ज योजना (Loan Plan)</strong> सापडली नाही, तर अ‍ॅप आपोआप नवीन योजना तयार करून पुढे वापरण्यासाठी जतन करेल.</li>
                <li><strong>मागील तारखेची कर्जे:</strong> सुरुवातीच्या तारखेपासून आजपर्यंतचे हप्ते <strong>Paid</strong> करायचे का <strong>Pending</strong> ठेवायचे ते निवडा.</li>
                <li><strong>दुबार सक्रिय ग्राहक:</strong> त्या ग्राहकाला <strong>वगळा (Skip)</strong> किंवा बंद दिनांक देऊन <strong>जुने कर्ज बंद करा व Term #2 सुरू करा</strong> निवडा.</li>
                <li><strong>पुष्टी करा व सर्व डेटा प्रोसेस करा</strong> दाबा आणि शेवटी संपूर्ण सारांश पहा.</li>
              </ol>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

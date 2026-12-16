"use client";

import React from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function UserGuidePage() {
  const { lang, t } = useLanguage();

  return (
    <AppShell>
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.guide.title}</h1>
          <p className="text-sm text-slate-500">{t.guide.subtitle}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {lang === "mr"
                ? "१. मुख्य आर्थिक नियम (Financial Safety Rules)"
                : "1. Core Financial Integrity Rules"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            {lang === "mr" ? (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>स्वतंत्र ग्राहक खाते:</strong> प्रत्येक ग्राहकाला वेगळा <code>CUST-XXXX</code> क्रमांक असतो. समान नाव किंवा मोबाईल असलेले ग्राहक कधीही एकत्र (merge) केले जात नाहीत.
                </li>
                <li>
                  <strong>एक सक्रिय कर्ज नियम:</strong> एका ग्राहकाचे जुने कर्ज पूर्ण बंद (<code>COMPLETED</code> किंवा <code>PRECLOSED</code>) होईपर्यंत नवीन कर्ज देता येत नाही.
                </li>
                <li>
                  <strong>मूळ मुद्दल व करारानुसार परतफेड वेगळी ठेवा:</strong> उदा. ₹४०,००० मुद्दल × ₹१,००० × ६० दिवस = ₹६०,००० करारानुसार परतफेड. उर्वरित ₹२०,००० ला &quot;उर्वरित मुद्दल&quot; न म्हणता &quot;उर्वरित करारानुसार परतफेड&quot; म्हणतात.
                </li>
                <li>
                  <strong>अपरिवर्तनीय व्यवहार:</strong> एकदा नोंदवलेले पेमेंट बदलता किंवा हटवता येत नाही. चुकीची नोंद दुरुस्त करण्यासाठी फक्त Admin द्वारे <strong>Reversal</strong> करून नवीन नोंद केली जाते.
                </li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Every customer has an independent <code>CUST-XXXX</code> ID; identical names/mobiles are never auto-merged.</li>
                <li>A customer can have only one ACTIVE loan at a time (enforced at the database index level).</li>
                <li>Original Principal and Remaining Contractual Repayment are always displayed separately.</li>
                <li>Committed payments are immutable; corrections require an Admin Reversal record.</li>
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {lang === "mr"
                ? "२. दैनिक वसुली, अंशतः व अप्राप्त हप्ते"
                : "2. Daily Collections, Partial & Missed Payments"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700">
            {lang === "mr" ? (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>दररोज <strong>दैनिक वसुली</strong> पानावरून सक्रिय कर्जांचे वेळापत्रक तयार करा.</li>
                <li><strong>अंशतः पेमेंट:</strong> ₹१,००० ऐवजी ₹५०० जमा झाल्यास फक्त ₹५०० वजा होतात आणि स्थिती <code>अंशतः जमा</code> होते.</li>
                <li><strong>अप्राप्त हप्ता:</strong> टेलिग्राममध्ये नाव नसल्यास तो हप्ता आपोआप चुकलेला मानला जात नाही; तो <code>प्रलंबित</code> राहतो. अधिकृत ऑपरेटरने तपासणी करूनच <code>अप्राप्त</code> नोंदवावे.</li>
                <li><strong>दुबार पेमेंट संरक्षण:</strong> एकाच कर्जासाठी त्याच दिनांकाची दुसरी नोंद तात्काळ थांबवली जाते. खरोखर अतिरिक्त पेमेंट असल्यास Admin ने कारण लिहून मंजूर करावे.</li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Generate daily schedules idempotently from the Daily Collections page.</li>
                <li>Partial payments deduct only the actual received amount and show the remaining daily shortfall.</li>
                <li>Missing Telegram entries stay Pending and are never auto-marked Missed.</li>
                <li>Same-day duplicate payments are blocked unless explicitly approved by an Admin as an Additional Payment with a mandatory reason.</li>
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {lang === "mr"
                ? "३. टेलिग्राम गट आज्ञा (Telegram Group Commands)"
                : "3. Telegram Group Commands"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <pre className="overflow-x-auto rounded-md bg-slate-900 p-3 text-slate-100">{`/pay
CUST-0001 | LN-0001 | 1000 | 12/12/2026

/batch
DATE: 12/12/2026
Rahul Patil, 1000
Suresh More, 900

/finish
/preview
/confirm BATCH-0001
/cancel BATCH-0001
/status
/help`}</pre>
            <p className="text-sm text-slate-600">
              {lang === "mr"
                ? "पूर्ण सविस्तर मराठी वापरकर्ता पुस्तिका प्रकल्पातील docs/USER_GUIDE_MARATHI.md फाईलमध्ये देखील उपलब्ध आहे."
                : "The complete detailed Marathi Operator Manual is also available in docs/USER_GUIDE_MARATHI.md."}
            </p>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

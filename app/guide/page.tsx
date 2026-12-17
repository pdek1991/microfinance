"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Profile } from "@/types/database";
import { ShieldAlert } from "lucide-react";

export default function UserGuidePage() {
  const { lang, t } = useLanguage();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.profile) setProfile(data.profile);
      })
      .finally(() => setLoading(false));
  }, []);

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
      <div className="space-y-5 max-w-4xl">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.guide.title}</h1>
          <p className="text-sm text-slate-500">{t.guide.subtitle}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {lang === "mr"
                ? "१. कर्ज योजना (Loan Plans) व ग्राहक नोंदणी"
                : "1. Loan Plans & Customer Onboarding"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            {lang === "mr" ? (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>कर्ज योजना:</strong> 30, 45, 60 दिवस किंवा कस्टम कालावधीसह अद्वितीय नाव व कोड देऊन योजना तयार करा. कालावधीनुसार स्वयंचलित अल्फान्यूमेरिक ID (उदा. <code>LP45D0001</code>) तयार होतो.
                </li>
                <li>
                  <strong>अद्वितीय ग्राहक नाव:</strong> ग्राहकाचे नाव अद्वितीय ओळख आहे; दुबार नाव जतन होऊ दिले जात नाही.
                </li>
                <li>
                  <strong>ऐतिहासिक डेटा नोंदणी:</strong> जुने कर्ज असल्यास सुरुवातीची तारीख, कालावधी, मुद्दल, दैनिक हप्ता व आधीच जमा झालेली रक्कम भरून सर्व हिशोब अचूक जतन करता येतो.
                </li>
                <li>
                  <strong>नवीन कर्ज टर्म:</strong> जुने कर्ज पूर्ण बंद झाल्यावर त्याच नावावर नवीन कर्ज टर्म देता येते आणि शोधात चालू व मागील दोन्ही टर्म पाहता येतात.
                </li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Create Loan Plans with 30, 45, 60, or custom days, total repayment, unique name, and unique code. An alphanumeric ID (e.g., <code>LP45D0001</code>) is auto-assigned.</li>
                <li>Customer name is a unique identity; duplicate active names are flagged and blocked.</li>
                <li>Historical loans can be onboarded with past start date, tenure, principal, daily amount, and already recovered total.</li>
                <li>When a loan completes, close it and issue a new loan term under the same customer name; switch between current and previous terms in the Loans menu.</li>
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {lang === "mr"
                ? "२. दैनिक वसुली, स्वयंचलित रक्कम व Admin मंजुरी"
                : "2. Daily Collection Auto-Fill, Editing & Approval"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            {lang === "mr" ? (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>दररोज सक्रिय कर्जांची दैनिक वसुली रक्कम आपोआप भरलेली दिसते.</li>
                <li>Admin कोणत्याही ग्राहकाची रक्कम बदलू शकतो किंवा पैसे न आल्यास <strong>अप्राप्त (0)</strong> नोंदवू शकतो; अशा नोंदी डॅशबोर्डवर लाल रंगात हायलाइट होतात.</li>
                <li>प्रत्येक दिवसाची वसुली Admin ने <strong>Approve Daily Collection</strong> वर क्लिक करून मंजूर करणे आवश्यक आहे. अमंजूर दिवसांसाठी डॅशबोर्डवर पॉपअप दिसतो.</li>
                <li>केवळ Admin नोंदी जोडू व बदलू शकतो; इतर वापरकर्ते फक्त पाहू (Read-Only) शकतात. प्रत्येक कृतीची ऑडिट नोंद ठेवली जाते.</li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Every active loan&apos;s daily collection amount is auto-filled for each day.</li>
                <li>Admin can edit any user&apos;s amount manually or mark <strong>0 (Not Received)</strong>; Not Received items are highlighted on the Dashboard.</li>
                <li>Admin must approve each day&apos;s collection for it to be finalized; unapproved dates trigger a popup with direct View &amp; Approve options.</li>
                <li>Only Admin can add or edit records; other users have strict read-only access. Every manual and automatic activity is recorded in Audit Logs.</li>
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {lang === "mr" ? "३. कॅलेंडर व PDF अहवाल" : "3. Calendar & PDF Reports"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-slate-700 leading-relaxed">
            {lang === "mr" ? (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>कॅलेंडरमध्ये प्रत्येक तारखेला किती ग्राहकांची वसुली जमा झाली (उदा. 8/10 जमा) आणि एकूण रक्कम दिसते.</li>
                <li>अहवाल विभागात निवडलेल्या तारखांसाठी सर्व ग्राहक किंवा एका विशिष्ट ग्राहकाचा A4 PDF आणि CSV अहवाल डाउनलोड करता येतो.</li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1.5 pl-5">
                <li>The Calendar shows how many users&apos; collections were received on each date along with total collected amount.</li>
                <li>In Reports &amp; PDF, download A4 PDF or CSV reports for either All Users or any Particular User across selected dates.</li>
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

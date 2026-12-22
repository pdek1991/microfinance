/**
 * Authoritative transcription of `handwritten notes.pdf` (Pages 1, 3, and 4).
 * Page 2 is a duplicate photo of Page 1 and is intentionally skipped.
 *
 * Source-of-Truth Rule:
 *   - `pdfDisbursedDate` is the handwritten `दिनांक` column (Loan Disbursement Date).
 *   - `expectedCollectionStartDate` = `pdfDisbursedDate + 1 day`.
 *   - Entries on Page 4 #9–14 are the 6 circled renewals (Term #2) and MUST be flagged
 *     for manual review (> 1 day difference) — NEVER auto-modified!
 */

export interface PdfLedgerEntry {
  srLabel: string;
  page: number;
  name: string;
  pdfDisbursedDate: string; // YYYY-MM-DD (Loan Given Date from PDF)
  durationDays: number;
  principalAmount: number;
  dailyInstallment: number;
  recoveryAmount: number;
  isTermRenewalNote?: boolean;
  pdfNote?: string;
}

export const PDF_SOURCE_ENTRIES: PdfLedgerEntry[] = [
  // Page 1 (Sr 1–28)
  { srLabel: "p1-1",  page: 1, name: "गणेश पांचाळ",     pdfDisbursedDate: "2026-11-07", durationDays: 60, principalAmount: 40000, dailyInstallment: 1000, recoveryAmount: 60000 },
  { srLabel: "p1-2",  page: 1, name: "विजय भालेराव",    pdfDisbursedDate: "2026-11-07", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-3",  page: 1, name: "रवि यादव",        pdfDisbursedDate: "2026-11-10", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-4",  page: 1, name: "अप्रीत पटेल",      pdfDisbursedDate: "2026-11-12", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-5",  page: 1, name: "रामा चौगुले",     pdfDisbursedDate: "2026-10-18", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-6",  page: 1, name: "प्रज्वल मस्के",     pdfDisbursedDate: "2026-12-03", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-7",  page: 1, name: "प्रथमेश सुर्यवंशी", pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-8",  page: 1, name: "राहुल मस्के",      pdfDisbursedDate: "2026-12-06", durationDays: 50, principalAmount: 30000, dailyInstallment: 900,  recoveryAmount: 45000, pdfNote: "Verify overwritten 6/12 vs 8/12 on paper" },
  { srLabel: "p1-9",  page: 1, name: "गणेश येडे",       pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 40000, dailyInstallment: 1000, recoveryAmount: 60000 },
  { srLabel: "p1-10", page: 1, name: "करण डोंगरे",      pdfDisbursedDate: "2026-12-04", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-11", page: 1, name: "कैलास दास",       pdfDisbursedDate: "2026-10-31", durationDays: 60, principalAmount: 40000, dailyInstallment: 1000, recoveryAmount: 60000, pdfNote: "Circled in PDF (renewed p4-9)" },
  { srLabel: "p1-12", page: 1, name: "अकबर शेख",        pdfDisbursedDate: "2026-12-04", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-13", page: 1, name: "सुशांत चव्हाण",    pdfDisbursedDate: "2026-12-04", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-14", page: 1, name: "विकास काळे",      pdfDisbursedDate: "2026-12-15", durationDays: 60, principalAmount: 40000, dailyInstallment: 1000, recoveryAmount: 60000 },
  { srLabel: "p1-15", page: 1, name: "हेमंत भोसले",     pdfDisbursedDate: "2026-12-15", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-16", page: 1, name: "रोहीत गायकवाड",   pdfDisbursedDate: "2026-12-15", durationDays: 60, principalAmount: 40000, dailyInstallment: 1000, recoveryAmount: 60000 },
  { srLabel: "p1-17", page: 1, name: "मयुर जाधव",       pdfDisbursedDate: "2026-11-15", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000, pdfNote: "Circled in PDF (renewed p4-10)" },
  { srLabel: "p1-18", page: 1, name: "गणेश चव्हाण",     pdfDisbursedDate: "2026-11-15", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000, pdfNote: "Circled in PDF (renewed p4-11)" },
  { srLabel: "p1-19", page: 1, name: "शुभम कोकणे",      pdfDisbursedDate: "2026-11-15", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000, pdfNote: "Circled in PDF (renewed p4-12); handwritten 1000 typo = 10000" },
  { srLabel: "p1-20", page: 1, name: "कपील रणदीवे",     pdfDisbursedDate: "2026-11-17", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000, pdfNote: "Circled in PDF (renewed p4-13)" },
  { srLabel: "p1-21", page: 1, name: "आकाश झेंडे",      pdfDisbursedDate: "2026-11-17", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000, pdfNote: "Circled in PDF (renewed p4-14)" },
  { srLabel: "p1-22", page: 1, name: "संकेत जगताप",     pdfDisbursedDate: "2026-11-18", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000 },
  { srLabel: "p1-23", page: 1, name: "शाम लटके",        pdfDisbursedDate: "2026-11-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, pdfNote: "Handwritten running total confirms 20000" },
  { srLabel: "p1-24", page: 1, name: "नितीन फुले",      pdfDisbursedDate: "2026-11-21", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-25", page: 1, name: "राजविर चांदणे",    pdfDisbursedDate: "2026-11-22", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-26", page: 1, name: "आर्यन जाधव",      pdfDisbursedDate: "2026-11-26", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-27", page: 1, name: "अमोल थोरात",      pdfDisbursedDate: "2026-11-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p1-28", page: 1, name: "प्रविन कुंभार",     pdfDisbursedDate: "2026-11-24", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },

  // Page 3 (Sr 29–60)
  { srLabel: "p3-29", page: 3, name: "सागर वाडकर",      pdfDisbursedDate: "2026-11-25", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-30", page: 3, name: "तुषार हजारे",     pdfDisbursedDate: "2026-11-27", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-31", page: 3, name: "मनोज पाटील",      pdfDisbursedDate: "2026-11-27", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-32", page: 3, name: "पुरुषोत्तम सुर्वे",  pdfDisbursedDate: "2026-11-27", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, pdfNote: "Handwritten 3000 typo = 30000" },
  { srLabel: "p3-33", page: 3, name: "ऋषीकेश तोरणे",    pdfDisbursedDate: "2026-11-27", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-34", page: 3, name: "अभीषेक ताजने",    pdfDisbursedDate: "2026-11-27", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-35", page: 3, name: "विनोद सुरवसे",    pdfDisbursedDate: "2026-11-30", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-36", page: 3, name: "शरद बलादे",       pdfDisbursedDate: "2026-11-30", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-37", page: 3, name: "सौरभ बगाडे",      pdfDisbursedDate: "2026-11-30", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-38", page: 3, name: "महेश बोराडे",     pdfDisbursedDate: "2026-12-02", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-39", page: 3, name: "सुभान लोहार",     pdfDisbursedDate: "2026-12-02", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-40", page: 3, name: "गोविंद निखाते",    pdfDisbursedDate: "2026-12-02", durationDays: 50, principalAmount: 10000, dailyInstallment: 300,  recoveryAmount: 15000 },
  { srLabel: "p3-41", page: 3, name: "रमेश विराजदार",   pdfDisbursedDate: "2026-12-06", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-42", page: 3, name: "ओंकार मलजी",      pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-43", page: 3, name: "स्वपनिल साळुंखे",  pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-44", page: 3, name: "अथर्व खरात",      pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-45", page: 3, name: "बाळाजी शेळके",    pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-46", page: 3, name: "नवनाथ सकट",       pdfDisbursedDate: "2026-12-08", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-47", page: 3, name: "रोहीत माळी",      pdfDisbursedDate: "2026-12-09", durationDays: 60, principalAmount: 30000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-48", page: 3, name: "राजकुमार शर्मा",   pdfDisbursedDate: "2026-12-11", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-49", page: 3, name: "अर्जुन राठोड",     pdfDisbursedDate: "2026-12-11", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-50", page: 3, name: "रविंद्र सोनगीर",   pdfDisbursedDate: "2026-12-11", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-51", page: 3, name: "सागर लोणकर",      pdfDisbursedDate: "2026-12-11", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-52", page: 3, name: "महाविर कांबळे",    pdfDisbursedDate: "2026-12-11", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-53", page: 3, name: "साईनाथ गावंडे",   pdfDisbursedDate: "2026-12-11", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-54", page: 3, name: "वैभव गोरे",       pdfDisbursedDate: "2026-12-12", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-55", page: 3, name: "गौरव पोटे",       pdfDisbursedDate: "2026-12-12", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-56", page: 3, name: "मणीष पांडे",      pdfDisbursedDate: "2026-12-12", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-57", page: 3, name: "प्रमोद गोफणे",     pdfDisbursedDate: "2026-12-12", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-58", page: 3, name: "निखील जोशी",      pdfDisbursedDate: "2026-12-16", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-59", page: 3, name: "किशोर चव्हाण",     pdfDisbursedDate: "2026-12-16", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p3-60", page: 3, name: "गजानन सत्यगिरी",   pdfDisbursedDate: "2026-12-17", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },

  // Page 4 (1–8 new customers)
  { srLabel: "p4-1",  page: 4, name: "सतीष दळवी",       pdfDisbursedDate: "2026-12-17", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-2",  page: 4, name: "गगन चौधरी",       pdfDisbursedDate: "2026-12-17", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-3",  page: 4, name: "मयुर पंडित",       pdfDisbursedDate: "2026-12-19", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-4",  page: 4, name: "पार्थ सोनवणे",     pdfDisbursedDate: "2026-12-19", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-5",  page: 4, name: "कृष्णा राउत",      pdfDisbursedDate: "2026-12-19", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-6",  page: 4, name: "अजय देशमुख",      pdfDisbursedDate: "2026-12-19", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-7",  page: 4, name: "विलास लोंढे",      pdfDisbursedDate: "2026-12-19", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },
  { srLabel: "p4-8",  page: 4, name: "नरेश लोखंडे",     pdfDisbursedDate: "2026-12-19", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000 },

  // Page 4 (9–14: 6 Term #2 renewals — STRICTLY excluded from auto-date-correction!)
  { srLabel: "p4-9",  page: 4, name: "कैलास दास",       pdfDisbursedDate: "2026-12-20", durationDays: 60, principalAmount: 40000, dailyInstallment: 1000, recoveryAmount: 60000, isTermRenewalNote: true, pdfNote: "Term #2 renewal (manual pre-closure workflow)" },
  { srLabel: "p4-10", page: 4, name: "मयुर जाधव",       pdfDisbursedDate: "2026-12-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, isTermRenewalNote: true, pdfNote: "Term #2 renewal (manual pre-closure workflow)" },
  { srLabel: "p4-11", page: 4, name: "गणेश चव्हाण",     pdfDisbursedDate: "2026-12-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, isTermRenewalNote: true, pdfNote: "Term #2 renewal (manual pre-closure workflow)" },
  { srLabel: "p4-12", page: 4, name: "शुभम कोकणे",      pdfDisbursedDate: "2026-12-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, isTermRenewalNote: true, pdfNote: "Term #2 renewal (manual pre-closure workflow)" },
  { srLabel: "p4-13", page: 4, name: "कपील रणदीवे",     pdfDisbursedDate: "2026-12-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, isTermRenewalNote: true, pdfNote: "Term #2 renewal (manual pre-closure workflow)" },
  { srLabel: "p4-14", page: 4, name: "आकाश झेंडे",      pdfDisbursedDate: "2026-12-20", durationDays: 60, principalAmount: 20000, dailyInstallment: 500,  recoveryAmount: 30000, isTermRenewalNote: true, pdfNote: "Term #2 renewal (manual pre-closure workflow)" },
];

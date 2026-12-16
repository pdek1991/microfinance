import { formatINR } from "@/lib/calculations/money";
import { formatDateDDMMYYYY, formatMarathiDate } from "@/lib/calculations/date";
import type { FinancialErrorCode } from "@/types/database";

export function formatMarathiPaymentSuccess(params: {
  customerName: string;
  loanCode: string;
  paymentDateISO: string;
  expectedAmount: number;
  actualReceivedAmount: number;
  totalActualReceived: number;
  remainingContractualRepayment: number;
  txnCode: string;
}): string {
  const isPartial = params.actualReceivedAmount < params.expectedAmount;

  if (isPartial) {
    const todayUnpaid = Math.max(0, params.expectedAmount - params.actualReceivedAmount);
    return [
      "🟡 अंशतः पेमेंट प्राप्त",
      "",
      `ग्राहक: ${params.customerName}`,
      `Loan ID: ${params.loanCode}`,
      `दिनांक: ${formatMarathiDate(params.paymentDateISO)}`,
      "",
      `अपेक्षित: ${formatINR(params.expectedAmount)}`,
      `जमा: ${formatINR(params.actualReceivedAmount)}`,
      `आजची बाकी: ${formatINR(todayUnpaid)}`,
      "",
      `एकूण जमा: ${formatINR(params.totalActualReceived)}`,
      `उर्वरित परतफेड: ${formatINR(params.remainingContractualRepayment)}`,
      "",
      `व्यवहार क्रमांक: ${params.txnCode}`,
      "स्थिती: PARTIAL",
    ].join("\n");
  }

  return [
    "✅ पेमेंट यशस्वीरीत्या नोंदवले",
    "",
    `ग्राहकाचे नाव: ${params.customerName}`,
    `Loan ID: ${params.loanCode}`,
    `दिनांक: ${formatMarathiDate(params.paymentDateISO)}`,
    "",
    `अपेक्षित रक्कम: ${formatINR(params.expectedAmount)}`,
    `प्रत्यक्ष जमा: ${formatINR(params.actualReceivedAmount)}`,
    "",
    `एकूण जमा: ${formatINR(params.totalActualReceived)}`,
    `उर्वरित परतफेड: ${formatINR(params.remainingContractualRepayment)}`,
    "",
    `व्यवहार क्रमांक: ${params.txnCode}`,
    "स्थिती: SUCCESS",
  ].join("\n");
}

export function formatMarathiDuplicateAlert(params: {
  customerName: string;
  loanCode?: string | null;
  paymentDateISO: string;
  existingAmount: number;
  newAmount: number;
}): string {
  return [
    "⚠️ DUPLICATE PAYMENT ALERT",
    "",
    `ग्राहक: ${params.customerName}`,
    params.loanCode ? `Loan ID: ${params.loanCode}` : null,
    `दिनांक: ${formatDateDDMMYYYY(params.paymentDateISO)}`,
    "",
    `आधी जमा: ${formatINR(params.existingAmount)}`,
    `नवीन नोंद: ${formatINR(params.newAmount)}`,
    "",
    "स्थिती: DUPLICATE / NEEDS REVIEW",
    "",
    "नवीन व्यवहार सेव्ह केलेला नाही.",
    "आधीची नोंद सुरक्षित आहे.",
    "कृपया तपासणी करा.",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

export function formatMarathiPaymentRejected(params: {
  customerLabel: string;
  loanCode?: string | null;
  paymentDateISO?: string | null;
  amount?: number | null;
  errorCode: FinancialErrorCode | string;
  reasonMr: string;
  correctiveActionMr?: string | null;
}): string {
  return [
    "❌ पेमेंट नोंदवले नाही",
    "",
    `ग्राहक: ${params.customerLabel}`,
    params.loanCode ? `Loan ID: ${params.loanCode}` : null,
    params.paymentDateISO ? `दिनांक: ${formatDateDDMMYYYY(params.paymentDateISO)}` : null,
    params.amount !== null && params.amount !== undefined ? `रक्कम: ${formatINR(params.amount)}` : null,
    `त्रुटी कोड: ${params.errorCode}`,
    `कारण: ${params.reasonMr}`,
    params.correctiveActionMr ? `उपाय: ${params.correctiveActionMr}` : null,
    "",
    "नवीन व्यवहार सेव्ह केलेला नाही.",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

export function formatMarathiBatchPreview(params: {
  batchCode: string;
  businessDateISO: string | null;
  validCount: number;
  needsReviewCount: number;
  duplicateCount: number;
  invalidCount: number;
  missingCustomers: Array<{
    customerCode: string;
    customerName: string;
    loanCode: string;
    expectedAmount: number;
  }>;
  reviewLines: Array<{ lineNumber: number; rawLine: string; reasonMr: string }>;
}): string {
  const lines = [
    `📋 बॅच पडताळणी पूर्वावलोकन (${params.batchCode})`,
    params.businessDateISO ? `दिनांक: ${formatDateDDMMYYYY(params.businessDateISO)}` : null,
    `⚠️ टीप: हे केवळ पूर्वावलोकन आहे; अद्याप कोणतेही पेमेंट जमा झालेले नाही.`,
    "",
    `✅ वैध नोंदी: ${params.validCount}`,
    `🟡 तपासणी आवश्यक (NEEDS_REVIEW): ${params.needsReviewCount}`,
    `⚠️ दुबार (DUPLICATE): ${params.duplicateCount}`,
    `❌ अवैध (INVALID): ${params.invalidCount}`,
  ];

  if (params.reviewLines.length > 0) {
    lines.push("", "तपासणी आवश्यक ओळी:");
    for (const item of params.reviewLines.slice(0, 10)) {
      lines.push(`• ओळ ${item.lineNumber}: ${item.rawLine} -> ${item.reasonMr}`);
    }
  }

  if (params.missingCustomers.length > 0) {
    lines.push("", `📌 बॅचमध्ये नसलेले सक्रिय ग्राहक (${params.missingCustomers.length}):`);
    for (const m of params.missingCustomers.slice(0, 15)) {
      lines.push(`• ${m.customerCode} | ${m.customerName} (${m.loanCode}) - अपेक्षित ${formatINR(m.expectedAmount)}`);
    }
    lines.push("टीप: नाव नसल्यामुळे हप्ता अप्राप्त मानलेला नाही; या नोंदी 'प्रलंबित' राहतील.");
  }

  lines.push("", `मंजुरीसाठी Admin ने पाठवावे: /confirm ${params.batchCode}`);
  lines.push(`रद्द करण्यासाठी: /cancel ${params.batchCode}`);

  return lines.filter((l) => l !== null).join("\n");
}

export function formatMarathiBatchSummary(params: {
  batchCode: string;
  status: string;
  processedCount: number;
  failedCount: number;
  skippedReviewCount: number;
  totalAmountPosted: number;
}): string {
  return [
    `📊 बॅच अंतिम सारांश (${params.batchCode})`,
    `स्थिती: ${params.status}`,
    `✅ यशस्वी जमा: ${params.processedCount}`,
    `🟡 प्रलंबित/तपासणी आवश्यक: ${params.skippedReviewCount}`,
    `❌ अयशस्वी: ${params.failedCount}`,
    `💰 एकूण जमा रक्कम: ${formatINR(params.totalAmountPosted)}`,
  ].join("\n");
}

export function formatMarathiClosureNotice(params: {
  customerName: string;
  loanCode: string;
  closureType: string;
  closureDateISO: string;
  settlementAmount: number;
  adjustmentAmount: number;
}): string {
  return [
    "🏁 कर्ज खाते बंद झाले",
    "",
    `ग्राहक: ${params.customerName}`,
    `Loan ID: ${params.loanCode}`,
    `प्रकार: ${params.closureType === "PRECLOSURE" ? "मुदतपूर्व बंद (Preclosure)" : "पूर्ण बंद (Completed)"}`,
    `दिनांक: ${formatDateDDMMYYYY(params.closureDateISO)}`,
    `अंतिम तडजोड जमा: ${formatINR(params.settlementAmount)}`,
    params.adjustmentAmount > 0 ? `मंजूर सवलत: ${formatINR(params.adjustmentAmount)}` : null,
    "भविष्यातील प्रलंबित हप्ते रद्द केले आहेत; जुना इतिहास सुरक्षित आहे.",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

export function formatMarathiHelpMessage(): string {
  return [
    "📘 मायक्रोफायनान्स टेलिग्राम बॉट आज्ञा (Commands)",
    "",
    "1️⃣ एकल पेमेंट (/pay):",
    "/pay",
    "CUST-0001 | LN-0001 | 1000 | 12/12/2026",
    "किंवा: Rahul Patil, 1000, 12/12/2026",
    "",
    "2️⃣ दैनिक बॅच (/batch):",
    "/batch",
    "DATE: 12/12/2026",
    "Rahul Patil, 1000",
    "Suresh More, 900",
    "",
    "3️⃣ बॅच बंद करून पडताळणी (/finish):",
    "/finish",
    "",
    "4️⃣ पूर्वावलोकन (/preview) व स्थिती (/status):",
    "/preview | /status",
    "",
    "5️⃣ Admin मंजुरी व रद्दीकरण:",
    "/confirm BATCH-0001",
    "/cancel BATCH-0001",
    "",
    "⚠️ सुरक्षा नियम: केवळ अधिकृत गटातील व अधिकृत सदस्यांचेच संदेश स्वीकारले जातात.",
  ].join("\n");
}

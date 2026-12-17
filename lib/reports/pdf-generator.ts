import path from "path";
import fs from "fs";
import PDFDocument from "pdfkit";
import { formatINR } from "@/lib/calculations/money";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";

export interface PdfLedgerRow {
  dayNumber: number;
  customerName: string;
  dateISO: string;
  principalEntry: number | null;
  expectedAmount: number;
  actualReceived: number;
  cumulativeReceived: number;
  remainingBalance: number;
  status: string;
  remarks: string;
}

export interface CustomerLedgerPdfInput {
  companyName: string;
  customerCode: string;
  customerName: string;
  mobileNumber: string;
  address: string;
  loanCode: string;
  planName: string;
  startDateISO: string;
  expectedEndDateISO: string;
  originalPrincipal: number;
  dailyInstallment: number;
  durationDays: number;
  totalContractualRepayment: number;
  totalActualReceived: number;
  totalApprovedAdjustments: number;
  remainingContractualRepayment: number;
  status: string;
  rows: PdfLedgerRow[];
  closures?: Array<{
    closureCode: string;
    closureType: string;
    closureDateISO: string;
    settlementAmount: number;
    adjustmentAmount: number;
  }>;
  lang?: "mr" | "en";
}

export interface BusinessReportPdfInput {
  companyName: string;
  title: string;
  periodLabel: string;
  columns: string[];
  rows: string[][];
  summaryTotals?: Array<{ label: string; value: string }>;
}

function resolveFontPaths(): { regular: string | null; bold: string | null } {
  const regular = path.join(process.cwd(), "public", "fonts", "NotoSansDevanagari-Regular.ttf");
  const bold = path.join(process.cwd(), "public", "fonts", "NotoSansDevanagari-Bold.ttf");
  return {
    regular: fs.existsSync(regular) ? regular : null,
    bold: fs.existsSync(bold) ? bold : null,
  };
}

function attachPageNumbers(doc: PDFKit.PDFDocument) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc
      .fontSize(8)
      .fillColor("#64748b")
      .text(
        `Page ${i + 1} / ${range.count}`,
        doc.page.margins.left,
        doc.page.height - 28,
        { align: "right", width: doc.page.width - doc.page.margins.left - doc.page.margins.right }
      );
  }
}

export async function generateCustomerLedgerPdf(input: CustomerLedgerPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: "A4",
        margin: 32,
        bufferPages: true,
        info: {
          Title: `${input.loanCode} - ${input.customerName}`,
          Author: input.companyName,
        },
      });

      const chunks: Buffer[] = [];
      doc.on("data", (c: Buffer) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const fonts = resolveFontPaths();
      if (fonts.regular) doc.registerFont("NotoRegular", fonts.regular);
      if (fonts.bold) doc.registerFont("NotoBold", fonts.bold);

      const regularFont = fonts.regular ? "NotoRegular" : "Helvetica";
      const boldFont = fonts.bold ? "NotoBold" : "Helvetica-Bold";

      const isMr = input.lang !== "en";

      // Header
      doc.font(boldFont).fontSize(15).fillColor("#0f172a").text(input.companyName, { align: "center" });
      doc
        .font(regularFont)
        .fontSize(10)
        .fillColor("#475569")
        .text(
          isMr
            ? `ग्राहक कर्ज खाते नोंदवही (A4) | दिनांक: ${formatDateDDMMYYYY(getTodayIST())}`
            : `Customer Loan Ledger (A4) | Report Date: ${formatDateDDMMYYYY(getTodayIST())}`,
          { align: "center" }
        );
      doc.moveDown(0.7);

      // Summary Box
      const boxTop = doc.y;
      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      doc
        .roundedRect(doc.page.margins.left, boxTop, pageWidth, 88, 4)
        .fillAndStroke("#f8fafc", "#cbd5e1");

      doc.fillColor("#0f172a").font(boldFont).fontSize(9);
      const col1X = doc.page.margins.left + 10;
      const col2X = doc.page.margins.left + pageWidth / 2 + 6;

      doc.text(`${isMr ? "ग्राहक" : "Customer"}: ${input.customerName} (${input.customerCode})`, col1X, boxTop + 8);
      doc.font(regularFont).fontSize(8.5);
      doc.text(`${isMr ? "मोबाईल" : "Mobile"}: ${input.mobileNumber}`, col1X, boxTop + 23);
      doc.text(`${isMr ? "पत्ता" : "Address"}: ${input.address}`, col1X, boxTop + 37, { width: pageWidth / 2 - 20 });
      doc.text(`${isMr ? "कर्ज क्र." : "Loan ID"}: ${input.loanCode} | ${input.planName}`, col1X, boxTop + 53);
      doc.text(
        `${isMr ? "सुरुवात" : "Start"}: ${formatDateDDMMYYYY(input.startDateISO)} | ${isMr ? "स्थिती" : "Status"}: ${input.status}`,
        col1X,
        boxTop + 68
      );

      doc.font(boldFont).fontSize(8.5);
      doc.text(
        `${isMr ? "मूळ मुद्दल (Original Principal)" : "Original Principal"}: ${formatINR(input.originalPrincipal)}`,
        col2X,
        boxTop + 8
      );
      doc.font(regularFont);
      doc.text(
        `${isMr ? "दैनिक हप्ता × दिवस" : "Daily × Days"}: ${formatINR(input.dailyInstallment)} × ${input.durationDays}`,
        col2X,
        boxTop + 23
      );
      doc.text(
        `${isMr ? "एकूण करार परतफेड" : "Contractual Repayment"}: ${formatINR(input.totalContractualRepayment)}`,
        col2X,
        boxTop + 38
      );
      doc.text(
        `${isMr ? "एकूण प्रत्यक्ष जमा" : "Actual Received"}: ${formatINR(input.totalActualReceived)}`,
        col2X,
        boxTop + 53
      );
      doc.font(boldFont).fillColor("#0f172a").text(
        `${isMr ? "उर्वरित परतफेड" : "Remaining Repayment"}: ${formatINR(input.remainingContractualRepayment)}`,
        col2X,
        boxTop + 68
      );

      doc.y = boxTop + 98;

      // Table Header
      const colWidths = [26, 78, 54, 48, 48, 48, 28, 52, 54, 52, 43];
      const headers = isMr
        ? ["क्र.", "नाव", "दिनांक", "मुद्दल", "अपेक्षित", "जमा", "दिवस", "एकूण", "बाकी", "स्थिती", "शेरा"]
        : ["Sr", "Customer", "Date", "Principal", "Expected", "Received", "Day", "Cumul.", "Remaining", "Status", "Notes"];

      const drawTableHeader = (yPos: number) => {
        doc.rect(doc.page.margins.left, yPos, pageWidth, 18).fill("#1e293b");
        doc.fillColor("#ffffff").font(boldFont).fontSize(7);
        let x = doc.page.margins.left + 3;
        headers.forEach((h, idx) => {
          doc.text(h, x, yPos + 5, { width: colWidths[idx] - 4, lineBreak: false });
          x += colWidths[idx];
        });
        return yPos + 18;
      };

      let y = drawTableHeader(doc.y);

      input.rows.forEach((r, idx) => {
        if (y > doc.page.height - 55) {
          doc.addPage();
          y = drawTableHeader(doc.page.margins.top);
        }

        if (idx % 2 === 1) {
          doc.rect(doc.page.margins.left, y, pageWidth, 16).fill("#f8fafc");
        }
        doc.rect(doc.page.margins.left, y, pageWidth, 16).stroke("#e2e8f0");

        const vals = [
          String(idx + 1),
          r.customerName,
          formatDateDDMMYYYY(r.dateISO),
          r.principalEntry ? formatINR(r.principalEntry) : "-",
          formatINR(r.expectedAmount),
          formatINR(r.actualReceived),
          String(r.dayNumber),
          formatINR(r.cumulativeReceived),
          formatINR(r.remainingBalance),
          r.status,
          r.remarks || "-",
        ];

        doc.fillColor("#0f172a").font(regularFont).fontSize(6.8);
        let x = doc.page.margins.left + 3;
        vals.forEach((val, colIdx) => {
          doc.text(val, x, y + 4, { width: colWidths[colIdx] - 4, lineBreak: false, ellipsis: true });
          x += colWidths[colIdx];
        });
        y += 16;
      });

      if (input.closures && input.closures.length > 0) {
        if (y > doc.page.height - 90) {
          doc.addPage();
          y = doc.page.margins.top;
        }
        doc.moveDown(1);
        doc.font(boldFont).fontSize(9.5).fillColor("#0f172a").text(
          isMr ? "कर्ज समाप्ती / मुदतपूर्व बंद तपशील:" : "Closure / Preclosure Details:",
          doc.page.margins.left,
          y + 10
        );
        let cy = doc.y + 4;
        for (const c of input.closures) {
          doc.font(regularFont).fontSize(8.5).text(
            `${c.closureCode} | ${c.closureType} | ${formatDateDDMMYYYY(c.closureDateISO)} | ${isMr ? "जमा" : "Settled"}: ${formatINR(c.settlementAmount)} | ${isMr ? "सवलत" : "Adjustment"}: ${formatINR(c.adjustmentAmount)}`,
            doc.page.margins.left,
            cy
          );
          cy += 14;
        }
      }

      attachPageNumbers(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export async function generateBusinessReportPdf(input: BusinessReportPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: "A4",
        margin: 32,
        bufferPages: true,
        info: { Title: input.title, Author: input.companyName },
      });

      const chunks: Buffer[] = [];
      doc.on("data", (c: Buffer) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const fonts = resolveFontPaths();
      if (fonts.regular) doc.registerFont("NotoRegular", fonts.regular);
      if (fonts.bold) doc.registerFont("NotoBold", fonts.bold);

      const regularFont = fonts.regular ? "NotoRegular" : "Helvetica";
      const boldFont = fonts.bold ? "NotoBold" : "Helvetica-Bold";

      doc.font(boldFont).fontSize(14).fillColor("#0f172a").text(input.companyName, { align: "center" });
      doc.font(boldFont).fontSize(11).text(input.title, { align: "center" });
      doc
        .font(regularFont)
        .fontSize(9)
        .fillColor("#475569")
        .text(`${input.periodLabel} | Generated: ${formatDateDDMMYYYY(getTodayIST())}`, { align: "center" });
      doc.moveDown(0.8);

      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const colCount = Math.max(1, input.columns.length);
      const colWidth = pageWidth / colCount;

      const drawHeader = (yPos: number) => {
        doc.rect(doc.page.margins.left, yPos, pageWidth, 18).fill("#1e293b");
        doc.fillColor("#ffffff").font(boldFont).fontSize(7.5);
        input.columns.forEach((c, idx) => {
          doc.text(c, doc.page.margins.left + idx * colWidth + 4, yPos + 5, {
            width: colWidth - 8,
            lineBreak: false,
          });
        });
        return yPos + 18;
      };

      let y = drawHeader(doc.y);

      input.rows.forEach((row, rIdx) => {
        if (y > doc.page.height - 60) {
          doc.addPage();
          y = drawHeader(doc.page.margins.top);
        }
        if (rIdx % 2 === 1) {
          doc.rect(doc.page.margins.left, y, pageWidth, 16).fill("#f8fafc");
        }
        doc.rect(doc.page.margins.left, y, pageWidth, 16).stroke("#e2e8f0");
        doc.fillColor("#0f172a").font(regularFont).fontSize(7.5);
        row.forEach((cell, cIdx) => {
          doc.text(cell ?? "-", doc.page.margins.left + cIdx * colWidth + 4, y + 4, {
            width: colWidth - 8,
            lineBreak: false,
            ellipsis: true,
          });
        });
        y += 16;
      });

      if (input.summaryTotals && input.summaryTotals.length > 0) {
        if (y > doc.page.height - 90) {
          doc.addPage();
          y = doc.page.margins.top;
        }
        y += 12;
        doc.font(boldFont).fontSize(9.5).fillColor("#0f172a");
        for (const item of input.summaryTotals) {
          doc.text(`${item.label}: ${item.value}`, doc.page.margins.left, y);
          y += 14;
        }
      }

      attachPageNumbers(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export interface UserDailyLedgerSection {
  customerName: string;
  customerCode: string;
  loanCode: string;
  termNumber: number;
  planName: string;
  startDateISO: string;
  expectedEndDateISO: string;
  closedDateISO: string | null;
  status: string;
  closureReason?: string | null;
  principalAmount: number;
  dailyInstallment: number;
  durationDays: number;
  totalContractualRepayment: number;
  totalActualReceived: number;
  remainingContractualRepayment: number;
  daysCompleted: number;
  expectedByDays: number;
  isMismatch: boolean;
  dailyRows: Array<{
    dateISO: string;
    dayNumber: number;
    expectedAmount: number;
    paidAmount: number;
    paymentMode: string;
    cumulativePaid: number;
    remainingBalance: number;
    status: string;
    notes: string;
  }>;
}

export interface AllUsersTransactionsPdfInput {
  companyName: string;
  title: string;
  fromISO: string;
  toISO: string;
  approvalStatus?: "APPROVED" | "PENDING" | "MIXED";
  totals: {
    totalUsers: number;
    paidCount: number;
    partialCount: number;
    missedCount: number;
    pendingCount: number;
    completedLoansCount: number;
    mismatchCount: number;
    totalExpectedPeriod: number;
    totalCollectedPeriod: number;
    totalPortfolioReceived: number;
    totalPortfolioPending: number;
  };
  users: UserDailyLedgerSection[];
  lang?: "mr" | "en";
}

function getStatusColors(status: string): { bg: string; fg: string } {
  switch (status) {
    case "PAID":
    case "COMPLETED":
    case "APPROVED":
      return { bg: "#dcfce7", fg: "#166534" };
    case "PARTIALLY_PAID":
      return { bg: "#fef3c7", fg: "#92400e" };
    case "MISSED":
      return { bg: "#ffe4e6", fg: "#be123c" };
    case "PRECLOSED":
      return { bg: "#dbeafe", fg: "#1e40af" };
    case "CANCELLED":
    case "REVERSED":
      return { bg: "#f1f5f9", fg: "#475569" };
    default:
      return { bg: "#f1f5f9", fg: "#334155" };
  }
}

/**
 * Generates a colorful A4 PDF with summary cards, daily transaction status overview,
 * and per-user heading + daily payments table for all users (or filtered user) across selected dates.
 */
export async function generateAllUsersTransactionsPdf(
  input: AllUsersTransactionsPdfInput
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: "A4",
        margin: 28,
        bufferPages: true,
        info: {
          Title: `${input.title} (${input.fromISO} - ${input.toISO})`,
          Author: input.companyName,
        },
      });

      const chunks: Buffer[] = [];
      doc.on("data", (c: Buffer) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const fonts = resolveFontPaths();
      if (fonts.regular) doc.registerFont("NotoRegular", fonts.regular);
      if (fonts.bold) doc.registerFont("NotoBold", fonts.bold);

      const regularFont = fonts.regular ? "NotoRegular" : "Helvetica";
      const boldFont = fonts.bold ? "NotoBold" : "Helvetica-Bold";
      const isMr = input.lang !== "en";
      const left = doc.page.margins.left;
      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const bottomLimit = doc.page.height - 42;

      // 1. Colorful Top Header Banner
      doc.roundedRect(left, 24, pageWidth, 54, 6).fill("#0f172a");
      doc.fillColor("#ffffff").font(boldFont).fontSize(14).text(input.companyName, left + 12, 31, {
        width: pageWidth - 110,
      });
      doc.fillColor("#93c5fd").font(boldFont).fontSize(10).text(input.title, left + 12, 49, {
        width: pageWidth - 110,
      });
      const periodText =
        input.fromISO === input.toISO
          ? `${isMr ? "दिनांक" : "Date"}: ${formatDateDDMMYYYY(input.fromISO)}`
          : `${formatDateDDMMYYYY(input.fromISO)} - ${formatDateDDMMYYYY(input.toISO)}`;
      doc.fillColor("#cbd5e1").font(regularFont).fontSize(8).text(periodText, left + 12, 64);

      if (input.approvalStatus) {
        const appColor = input.approvalStatus === "APPROVED" ? "#16a34a" : "#d97706";
        doc.roundedRect(left + pageWidth - 96, 36, 84, 22, 4).fill(appColor);
        doc.fillColor("#ffffff").font(boldFont).fontSize(8.5).text(input.approvalStatus, left + pageWidth - 96, 43, {
          width: 84,
          align: "center",
        });
      }

      // 2. Colorful KPI Cards Row
      const kpiY = 86;
      const kpiGap = 6;
      const kpiW = (pageWidth - kpiGap * 4) / 5;
      const kpiCards = [
        {
          label: isMr ? "ग्राहक / कर्ज" : "Total Loans",
          val: String(input.totals.totalUsers),
          sub: `${isMr ? "पूर्ण" : "Closed"}: ${input.totals.completedLoansCount}`,
          bg: "#eff6ff",
          border: "#93c5fd",
          fg: "#1d4ed8",
        },
        {
          label: isMr ? "जमा (Paid)" : "Paid",
          val: String(input.totals.paidCount),
          sub: `${isMr ? "अंशतः" : "Partial"}: ${input.totals.partialCount}`,
          bg: "#ecfdf5",
          border: "#6ee7b7",
          fg: "#047857",
        },
        {
          label: isMr ? "अप्राप्त / प्रलंबित" : "Missed / Pend",
          val: `${input.totals.missedCount} / ${input.totals.pendingCount}`,
          sub: `${isMr ? "फरक" : "Mismatch"}: ${input.totals.mismatchCount}`,
          bg: input.totals.missedCount > 0 || input.totals.mismatchCount > 0 ? "#fff1f2" : "#f8fafc",
          border: input.totals.missedCount > 0 || input.totals.mismatchCount > 0 ? "#fda4af" : "#cbd5e1",
          fg: input.totals.missedCount > 0 || input.totals.mismatchCount > 0 ? "#be123c" : "#334155",
        },
        {
          label: isMr ? "कालावधी जमा" : "Period Collected",
          val: formatINR(input.totals.totalCollectedPeriod),
          sub: `${isMr ? "अपेक्षित" : "Exp"}: ${formatINR(input.totals.totalExpectedPeriod)}`,
          bg: "#f0fdf4",
          border: "#86efac",
          fg: "#15803d",
        },
        {
          label: isMr ? "एकूण बाकी" : "Total Pending",
          val: formatINR(input.totals.totalPortfolioPending),
          sub: `${isMr ? "एकूण जमा" : "Paid"}: ${formatINR(input.totals.totalPortfolioReceived)}`,
          bg: "#fffbeb",
          border: "#fcd34d",
          fg: "#b45309",
        },
      ];

      kpiCards.forEach((c, idx) => {
        const x = left + idx * (kpiW + kpiGap);
        doc.roundedRect(x, kpiY, kpiW, 42, 4).fillAndStroke(c.bg, c.border);
        doc.fillColor("#475569").font(regularFont).fontSize(6.8).text(c.label, x + 5, kpiY + 5, {
          width: kpiW - 10,
          lineBreak: false,
          ellipsis: true,
        });
        doc.fillColor(c.fg).font(boldFont).fontSize(9.5).text(c.val, x + 5, kpiY + 16, {
          width: kpiW - 10,
          lineBreak: false,
          ellipsis: true,
        });
        doc.fillColor("#64748b").font(regularFont).fontSize(6.5).text(c.sub, x + 5, kpiY + 30, {
          width: kpiW - 10,
          lineBreak: false,
          ellipsis: true,
        });
      });

      let y = kpiY + 52;

      // 3. For single-day reports, include a colorful All-Users Daily Status Summary Table first
      const isSingleDay = input.fromISO === input.toISO;
      if (isSingleDay && input.users.length > 0) {
        doc.fillColor("#0f172a").font(boldFont).fontSize(9.5).text(
          isMr ? "सर्व ग्राहकांची दैनिक स्थिती सारांश" : "All Users Daily Transaction Status Summary",
          left,
          y
        );
        y += 14;

        const sCols = [22, 130, 56, 56, 56, 62, 68, pageWidth - 450];
        const sHeaders = isMr
          ? ["क्र.", "ग्राहक नाव", "कर्ज क्र.", "अपेक्षित", "जमा", "बाकी", "स्थिती", "जुळणी"]
          : ["Sr", "Customer Name", "Loan ID", "Expected", "Paid", "Pending", "Status", "Match"];

        const drawSummaryHeader = (yPos: number) => {
          doc.rect(left, yPos, pageWidth, 16).fill("#1e293b");
          doc.fillColor("#ffffff").font(boldFont).fontSize(7);
          let x = left + 3;
          sHeaders.forEach((h, idx) => {
            doc.text(h, x, yPos + 4, { width: sCols[idx] - 4, lineBreak: false });
            x += sCols[idx];
          });
          return yPos + 16;
        };

        y = drawSummaryHeader(y);

        input.users.forEach((u, idx) => {
          if (y > bottomLimit) {
            doc.addPage();
            y = drawSummaryHeader(doc.page.margins.top);
          }

          const row = u.dailyRows[0];
          const dayStatus = row?.status ?? (u.status === "COMPLETED" || u.status === "PRECLOSED" ? u.status : "PENDING");
          const colors = getStatusColors(dayStatus);

          doc.rect(left, y, pageWidth, 15).fill(idx % 2 === 1 ? "#f8fafc" : "#ffffff");
          doc.rect(left, y, pageWidth, 15).stroke("#e2e8f0");

          // Colored status badge cell
          const statusX = left + sCols[0] + sCols[1] + sCols[2] + sCols[3] + sCols[4] + sCols[5];
          doc.rect(statusX + 2, y + 2, sCols[6] - 4, 11).fill(colors.bg);

          const matchText = u.isMismatch
            ? `${isMr ? "फरक" : "Diff"}: ${formatINR(u.totalActualReceived - u.expectedByDays)}`
            : "OK";

          const cells = [
            String(idx + 1),
            u.customerName,
            u.loanCode,
            row ? formatINR(row.expectedAmount) : formatINR(u.dailyInstallment),
            row ? formatINR(row.paidAmount) : "₹0",
            formatINR(u.remainingContractualRepayment),
            dayStatus,
            matchText,
          ];

          let x = left + 3;
          cells.forEach((val, cIdx) => {
            doc
              .fillColor(
                cIdx === 6
                  ? colors.fg
                  : cIdx === 7 && u.isMismatch
                  ? "#be123c"
                  : cIdx === 4
                  ? "#047857"
                  : "#0f172a"
              )
              .font(cIdx === 1 || cIdx === 6 ? boldFont : regularFont)
              .fontSize(6.8)
              .text(val, x, y + 4, { width: sCols[cIdx] - 4, lineBreak: false, ellipsis: true });
            x += sCols[cIdx];
          });
          y += 15;
        });

        y += 14;
      }

      // 4. Per-User Heading + Daily Payments Table (for all selected dates)
      if (y > bottomLimit - 45) {
        doc.addPage();
        y = doc.page.margins.top;
      }

      doc.fillColor("#0f172a").font(boldFont).fontSize(10).text(
        isMr
          ? "ग्राहकनिहाय दैनिक व्यवहार तपशील (प्रत्येक ग्राहकाच्या नावाखाली)"
          : "Per-User Daily Payment Transactions",
        left,
        y
      );
      y += 15;

      const uCols = [56, 26, 52, 54, 46, 58, 58, 66, pageWidth - 416];
      const uHeaders = isMr
        ? ["दिनांक", "दिवस", "अपेक्षित", "जमा", "प्रकार", "एकूण जमा", "बाकी", "स्थिती", "टीप"]
        : ["Date", "Day", "Expected", "Paid", "Mode", "Cumul. Paid", "Remaining", "Status", "Notes"];

      const drawUserSubHeader = (yPos: number) => {
        doc.rect(left, yPos, pageWidth, 14).fill("#334155");
        doc.fillColor("#ffffff").font(boldFont).fontSize(6.8);
        let x = left + 3;
        uHeaders.forEach((h, idx) => {
          doc.text(h, x, yPos + 3.5, { width: uCols[idx] - 4, lineBreak: false });
          x += uCols[idx];
        });
        return yPos + 14;
      };

      for (const user of input.users) {
        // Need room for user heading (22) + summary bar (16) + table header (14) + at least 1 row (14) = ~66pt
        if (y > bottomLimit - 68) {
          doc.addPage();
          y = doc.page.margins.top;
        }

        // User Heading Bar (colored by status/mismatch)
        const headBg = user.isMismatch
          ? "#9f1239"
          : user.status === "COMPLETED"
          ? "#065f46"
          : user.status === "PRECLOSED"
          ? "#1e40af"
          : "#1e3a8a";

        doc.roundedRect(left, y, pageWidth, 20, 3).fill(headBg);
        doc.fillColor("#ffffff").font(boldFont).fontSize(9).text(
          `${user.customerName} (${user.customerCode} • ${user.loanCode} • T${user.termNumber})`,
          left + 8,
          y + 5,
          { width: pageWidth - 150, lineBreak: false, ellipsis: true }
        );
        const statusBadgeLabel = user.closureReason
          ? `${user.status} • ${user.closureReason}`
          : user.status;
        doc.fillColor("#fef08a").font(boldFont).fontSize(7.5).text(statusBadgeLabel, left + pageWidth - 142, y + 6, {
          width: 134,
          align: "right",
          lineBreak: false,
          ellipsis: true,
        });
        y += 20;

        // Sub-summary line under user heading
        const subBg = user.isMismatch ? "#fff1f2" : "#f8fafc";
        doc.rect(left, y, pageWidth, 16).fillAndStroke(subBg, "#cbd5e1");
        const mismatchMsg = user.isMismatch
          ? ` | ${isMr ? "विसंगती" : "MISMATCH"}: ${user.daysCompleted}d × ${formatINR(user.dailyInstallment)} = ${formatINR(user.expectedByDays)} vs ${formatINR(user.totalActualReceived)}`
          : "";
        doc
          .fillColor(user.isMismatch ? "#be123c" : "#334155")
          .font(user.isMismatch ? boldFont : regularFont)
          .fontSize(6.8)
          .text(
            `${isMr ? "मुद्दल" : "Loan"}: ${formatINR(user.principalAmount)} | ${isMr ? "दैनिक" : "Daily"}: ${formatINR(user.dailyInstallment)} × ${user.durationDays}d | ${isMr ? "एकूण जमा" : "Paid"}: ${formatINR(user.totalActualReceived)} | ${isMr ? "बाकी" : "Pending"}: ${formatINR(user.remainingContractualRepayment)}${mismatchMsg}`,
            left + 6,
            y + 4.5,
            { width: pageWidth - 12, lineBreak: false, ellipsis: true }
          );
        y += 16;

        if (user.dailyRows.length === 0) {
          doc.rect(left, y, pageWidth, 14).stroke("#e2e8f0");
          doc
            .fillColor("#64748b")
            .font(regularFont)
            .fontSize(6.8)
            .text(
              isMr ? "निवडलेल्या तारखांमध्ये व्यवहार नाहीत." : "No transactions in selected date range.",
              left + 6,
              y + 3.5
            );
          y += 20;
          continue;
        }

        y = drawUserSubHeader(y);

        user.dailyRows.forEach((r, rIdx) => {
          if (y > bottomLimit) {
            doc.addPage();
            doc.fillColor("#1e3a8a").font(boldFont).fontSize(8).text(
              `${user.customerName} (${user.loanCode}) — ${isMr ? "चालू" : "cont."}`,
              left,
              doc.page.margins.top
            );
            y = drawUserSubHeader(doc.page.margins.top + 12);
          }

          const sc = getStatusColors(r.status);
          const rowBg = r.status === "MISSED" ? "#fff1f2" : rIdx % 2 === 1 ? "#f8fafc" : "#ffffff";
          doc.rect(left, y, pageWidth, 14).fill(rowBg);
          doc.rect(left, y, pageWidth, 14).stroke("#e2e8f0");

          const statusX = left + uCols[0] + uCols[1] + uCols[2] + uCols[3] + uCols[4] + uCols[5] + uCols[6];
          doc.rect(statusX + 2, y + 2, uCols[7] - 4, 10).fill(sc.bg);

          const vals = [
            formatDateDDMMYYYY(r.dateISO),
            `#${r.dayNumber}`,
            formatINR(r.expectedAmount),
            formatINR(r.paidAmount),
            r.paymentMode || "-",
            formatINR(r.cumulativePaid),
            formatINR(r.remainingBalance),
            r.status,
            r.notes || "-",
          ];

          let x = left + 3;
          vals.forEach((val, cIdx) => {
            doc
              .fillColor(
                cIdx === 7 ? sc.fg : cIdx === 3 && r.paidAmount > 0 ? "#047857" : "#0f172a"
              )
              .font(cIdx === 3 || cIdx === 7 ? boldFont : regularFont)
              .fontSize(6.7)
              .text(val, x, y + 3.5, { width: uCols[cIdx] - 4, lineBreak: false, ellipsis: true });
            x += uCols[cIdx];
          });
          y += 14;
        });

        y += 8;
      }

      attachPageNumbers(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

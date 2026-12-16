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

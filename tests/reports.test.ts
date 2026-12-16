import { describe, expect, it } from "vitest";
import { generateBusinessReportPdf, generateCustomerLedgerPdf } from "@/lib/reports/pdf-generator";
import { generateCsvContent } from "@/lib/reports/csv-generator";

describe("PDF & CSV Reports Generation (Marathi + A4)", () => {
  it("generates valid A4 PDF buffer for customer ledger with Marathi text", async () => {
    const buf = await generateCustomerLedgerPdf({
      companyName: "मायक्रोफायनान्स दैनिक वसुली नोंदवही",
      customerCode: "CUST-0001",
      customerName: "राहुल पाटील",
      mobileNumber: "9876543210",
      address: "शिवाजी नगर, पुणे",
      loanCode: "LN-0001",
      planName: "₹40,000 Plan",
      startDateISO: "2026-12-01",
      expectedEndDateISO: "2027-01-29",
      originalPrincipal: 40000,
      dailyInstallment: 1000,
      durationDays: 60,
      totalContractualRepayment: 60000,
      totalActualReceived: 1500,
      totalApprovedAdjustments: 0,
      remainingContractualRepayment: 58500,
      status: "ACTIVE",
      rows: [
        {
          dayNumber: 1,
          customerName: "राहुल पाटील",
          dateISO: "2026-12-01",
          principalEntry: 40000,
          expectedAmount: 1000,
          actualReceived: 1000,
          cumulativeReceived: 1000,
          remainingBalance: 59000,
          status: "PAID",
          remarks: "-",
        },
        {
          dayNumber: 2,
          customerName: "राहुल पाटील",
          dateISO: "2026-12-02",
          principalEntry: null,
          expectedAmount: 1000,
          actualReceived: 500,
          cumulativeReceived: 1500,
          remainingBalance: 58500,
          status: "PARTIALLY_PAID",
          remarks: "अंशतः जमा",
        },
      ],
      lang: "mr",
    });

    expect(buf.byteLength).toBeGreaterThan(1000);
    expect(buf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
  });

  it("generates valid business report PDF and UTF-8 BOM CSV", async () => {
    const pdf = await generateBusinessReportPdf({
      companyName: "मायक्रोफायनान्स नोंदवही",
      title: "दैनिक वसुली अहवाल",
      periodLabel: "01/12/2026 - 12/12/2026",
      columns: ["क्र.", "ग्राहक", "रक्कम"],
      rows: [["TXN-00001", "राहुल पाटील", "₹1,000"]],
      summaryTotals: [{ label: "एकूण जमा", value: "₹1,000" }],
    });
    expect(pdf.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    const csv = generateCsvContent(["Name", "FormulaTest"], [["राहुल पाटील", "=SUM(A1:A2)"]]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=SUM(A1:A2)");
  });
});

import { describe, expect, it } from "vitest";
import {
  calculateLoanBalances,
  calculateLoanPlanTotals,
  evaluateDailyScheduleStatus,
  formatINR,
  parseRupeesToPaise,
  validatePreclosureSettlement,
} from "@/lib/calculations/money";
import { parseFlexibleDateToISO } from "@/lib/calculations/date";

describe("Financial Calculation Engine (Zero Float Arithmetic)", () => {
  it("1. computes ₹40,000 plan: ₹1,000 × 60 = ₹60,000", () => {
    const plan = calculateLoanPlanTotals({
      principalRupees: 40000,
      dailyInstallmentRupees: 1000,
      durationDays: 60,
    });
    expect(plan.originalPrincipalPaise).toBe(4000000);
    expect(plan.totalContractualRepaymentPaise).toBe(6000000);
    expect(plan.contractualMarkupPaise).toBe(2000000);
  });

  it("2. computes ₹30,000 plan: ₹900 × 50 = ₹45,000", () => {
    const plan = calculateLoanPlanTotals({
      principalRupees: 30000,
      dailyInstallmentRupees: 900,
      durationDays: 50,
    });
    expect(plan.originalPrincipalPaise).toBe(3000000);
    expect(plan.totalContractualRepaymentPaise).toBe(4500000);
  });

  it("3. computes ₹20,000 plan: ₹500 × 60 = ₹30,000", () => {
    const plan = calculateLoanPlanTotals({
      principalRupees: 20000,
      dailyInstallmentRupees: 500,
      durationDays: 60,
    });
    expect(plan.originalPrincipalPaise).toBe(2000000);
    expect(plan.totalContractualRepaymentPaise).toBe(3000000);
  });

  it("4. handles ₹500 partial payment against ₹1,000 expected", () => {
    const dayEval = evaluateDailyScheduleStatus({
      expectedPaise: parseRupeesToPaise(1000),
      actualReceivedPaise: parseRupeesToPaise(500),
    });
    expect(dayEval.status).toBe("PARTIALLY_PAID");
    expect(dayEval.actualReceivedPaise).toBe(50000);
    expect(dayEval.unpaidDailyAmountPaise).toBe(50000);

    const bal = calculateLoanBalances({
      originalPrincipalPaise: parseRupeesToPaise(40000),
      totalContractualRepaymentPaise: parseRupeesToPaise(60000),
      committedPaymentsPaise: [parseRupeesToPaise(500)],
    });
    expect(bal.totalActualReceivedPaise).toBe(50000);
    expect(bal.remainingContractualRepaymentPaise).toBe(5950000);
    expect(bal.originalPrincipalPaise).toBe(4000000);
  });

  it("5. missed payment does not reduce contractual balance", () => {
    const dayEval = evaluateDailyScheduleStatus({
      expectedPaise: parseRupeesToPaise(1000),
      actualReceivedPaise: 0,
      isMissedMarked: true,
    });
    expect(dayEval.status).toBe("MISSED");

    const bal = calculateLoanBalances({
      originalPrincipalPaise: parseRupeesToPaise(40000),
      totalContractualRepaymentPaise: parseRupeesToPaise(60000),
      committedPaymentsPaise: [],
    });
    expect(bal.remainingContractualRepaymentPaise).toBe(6000000);
  });

  it("validates preclosure settlement with and without approved discount", () => {
    const bad = validatePreclosureSettlement({
      outstandingPaise: parseRupeesToPaise(20000),
      settlementReceivedPaise: parseRupeesToPaise(18000),
      approvedAdjustmentPaise: 0,
    });
    expect(bad.valid).toBe(false);
    expect(bad.errorCode).toBe("BALANCE_MISMATCH");

    const missingReason = validatePreclosureSettlement({
      outstandingPaise: parseRupeesToPaise(20000),
      settlementReceivedPaise: parseRupeesToPaise(18000),
      approvedAdjustmentPaise: parseRupeesToPaise(2000),
      adjustmentReason: "",
    });
    expect(missingReason.valid).toBe(false);
    expect(missingReason.errorCode).toBe("ADJUSTMENT_REASON_REQUIRED");

    const ok = validatePreclosureSettlement({
      outstandingPaise: parseRupeesToPaise(20000),
      settlementReceivedPaise: parseRupeesToPaise(18000),
      approvedAdjustmentPaise: parseRupeesToPaise(2000),
      adjustmentReason: "Approved early closure discount",
    });
    expect(ok.valid).toBe(true);
  });

  it("formats INR and parses strict calendar dates", () => {
    expect(formatINR(60000)).toBe("₹60,000");
    expect(parseFlexibleDateToISO("12/12/2026")).toBe("2026-12-12");
    expect(parseFlexibleDateToISO("31/02/2026")).toBeNull();
  });
});

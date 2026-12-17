import { describe, expect, it } from "vitest";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";

describe("Loan Reconciliation (Days × Daily Collection vs Total Paid)", () => {
  it("matches when daysCompleted * daily_installment equals total_actual_received", () => {
    const recon = calculateLoanReconciliation(
      {
        start_date: "2026-11-18",
        expected_end_date: "2027-01-16",
        closed_date: null,
        status: "ACTIVE",
        daily_installment: 500,
        duration_days: 60,
        total_contractual_repayment: 30000,
        total_actual_received: 15000,
      },
      "2026-12-17"
    );
    expect(recon.daysCompleted).toBe(30);
    expect(recon.expectedByDaysRupees).toBe(15000);
    expect(recon.isMismatch).toBe(false);
    expect(recon.severity).toBe("MATCHED");
  });

  it("highlights SHORT mismatch when total paid is less than daysCompleted * daily_installment", () => {
    const recon = calculateLoanReconciliation(
      {
        start_date: "2026-10-18",
        expected_end_date: "2026-12-16",
        closed_date: "2026-12-16",
        status: "COMPLETED",
        daily_installment: 500,
        duration_days: 60,
        total_contractual_repayment: 30000,
        total_actual_received: 29000,
      },
      "2026-12-17"
    );
    expect(recon.daysCompleted).toBe(60);
    expect(recon.expectedByDaysRupees).toBe(30000);
    expect(recon.actualReceivedRupees).toBe(29000);
    expect(recon.differenceRupees).toBe(-1000);
    expect(recon.isMismatch).toBe(true);
    expect(recon.severity).toBe("SHORT");
  });

  it("highlights AHEAD mismatch when total paid exceeds daysCompleted * daily_installment", () => {
    const recon = calculateLoanReconciliation(
      {
        start_date: "2026-12-10",
        expected_end_date: "2027-02-07",
        closed_date: null,
        status: "ACTIVE",
        daily_installment: 500,
        duration_days: 60,
        total_contractual_repayment: 30000,
        total_actual_received: 5000,
      },
      "2026-12-17"
    );
    expect(recon.daysCompleted).toBe(8);
    expect(recon.expectedByDaysRupees).toBe(4000);
    expect(recon.differenceRupees).toBe(1000);
    expect(recon.isMismatch).toBe(true);
    expect(recon.severity).toBe("AHEAD");
  });

  it("treats fully settled PRECLOSED loan as non-mismatch", () => {
    const recon = calculateLoanReconciliation(
      {
        start_date: "2026-11-01",
        expected_end_date: "2026-12-30",
        closed_date: "2026-12-10",
        status: "PRECLOSED",
        daily_installment: 500,
        duration_days: 60,
        total_contractual_repayment: 30000,
        total_actual_received: 28000,
        total_approved_adjustments: 2000,
      },
      "2026-12-17"
    );
    expect(recon.isMismatch).toBe(false);
    expect(recon.severity).toBe("PRECLOSED");
  });
});

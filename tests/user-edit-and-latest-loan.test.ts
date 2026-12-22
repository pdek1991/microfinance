import { describe, expect, it } from "vitest";
import {
  calculatePortfolioTotals,
  computeNewLoanImpact,
  computePrecloseImpact,
  computeUserEditImpact,
  filterLatestLoansForCalculation,
  getCollectionStartFromDisbursedDate,
  getLoanDisbursedDate,
  type LoanLike,
} from "@/lib/calculations/user-edit-preview";

const baseCustomer = {
  full_name: "Ramesh Patil",
  mobile_number: "9876543210",
  address: "Pune",
  reference_id: null,
  notes: null,
  status: "ACTIVE",
};

const activeLoanA: LoanLike & { notes?: string | null } = {
  id: "loan-a",
  customer_id: "cust-1",
  term_number: 1,
  status: "ACTIVE",
  principal_amount: 40000,
  daily_installment: 1000,
  duration_days: 45,
  total_contractual_repayment: 45000,
  total_actual_received: 10000,
  total_approved_adjustments: 0,
  remaining_contractual_repayment: 35000,
  start_date: "2026-12-13", // 10 days elapsed through 2026-12-22
  expected_end_date: "2027-01-26",
  closed_date: null,
  created_at: "2026-12-12T10:00:00Z",
  notes: null,
};

const otherCustomerLoan: LoanLike = {
  id: "loan-b",
  customer_id: "cust-2",
  term_number: 1,
  status: "ACTIVE",
  principal_amount: 20000,
  daily_installment: 500,
  duration_days: 45,
  total_contractual_repayment: 22500,
  total_actual_received: 5000,
  total_approved_adjustments: 0,
  remaining_contractual_repayment: 17500,
  start_date: "2026-12-13",
  expected_end_date: "2027-01-26",
  closed_date: null,
  created_at: "2026-12-12T10:00:00Z",
};

describe("1-day loan given vs daily collection start date rule", () => {
  it("keeps loan given date 1 day before daily collection start date", () => {
    expect(getLoanDisbursedDate("2026-12-23")).toBe("2026-12-22");
    expect(getCollectionStartFromDisbursedDate("2026-12-22")).toBe("2026-12-23");
  });
});

describe("Latest-loan-only calculation rule", () => {
  it("excludes superseded previous closed loan terms from portfolio totals", () => {
    const term1Closed: LoanLike = {
      ...activeLoanA,
      id: "loan-a-t1",
      term_number: 1,
      status: "COMPLETED",
      total_actual_received: 45000,
      remaining_contractual_repayment: 0,
      closed_date: "2026-12-10",
    };
    const term2Active: LoanLike = {
      ...activeLoanA,
      id: "loan-a-t2",
      term_number: 2,
      status: "ACTIVE",
      principal_amount: 50000,
      total_contractual_repayment: 60000,
      daily_installment: 1000,
      duration_days: 60,
      total_actual_received: 5000,
      remaining_contractual_repayment: 55000,
    };

    const { activeCalculationLoans, supersededLoanIds } = filterLatestLoansForCalculation([
      term1Closed,
      term2Active,
      otherCustomerLoan,
    ]);

    expect(activeCalculationLoans.map((l) => l.id).sort()).toEqual(["loan-a-t2", "loan-b"]);
    expect(supersededLoanIds.has("loan-a-t1")).toBe(true);
    expect(supersededLoanIds.has("loan-a-t2")).toBe(false);

    const totals = calculatePortfolioTotals([term1Closed, term2Active, otherCustomerLoan]);
    expect(totals.totalDisbursed).toBe(70000); // 50k + 20k (40k old term excluded)
    expect(totals.totalReceivable).toBe(82500); // 60k + 22.5k
    expect(totals.totalCollected).toBe(10000); // 5k + 5k
    expect(totals.totalPending).toBe(72500); // 55k + 17.5k
    expect(totals.dailyTarget).toBe(1500); // 1000 + 500
    expect(totals.activeLoansCount).toBe(2);
  });

  it("ignores cancelled loans completely", () => {
    const cancelled: LoanLike = { ...activeLoanA, id: "loan-c", customer_id: "cust-3", status: "CANCELLED" };
    const totals = calculatePortfolioTotals([activeLoanA, cancelled]);
    expect(totals.totalDisbursed).toBe(40000);
  });
});

describe("User edit impact preview & bilingual disclaimers", () => {
  const portfolioBefore = calculatePortfolioTotals([activeLoanA, otherCustomerLoan]);

  it("produces zero financial delta for profile-only edits", () => {
    const impact = computeUserEditImpact({
      oldCustomer: baseCustomer,
      newCustomer: { ...baseCustomer, full_name: "Ramesh K. Patil" },
      oldLoan: activeLoanA,
      newLoan: {
        start_date: activeLoanA.start_date,
        principal_amount: Number(activeLoanA.principal_amount),
        daily_installment: Number(activeLoanA.daily_installment),
        duration_days: activeLoanA.duration_days,
        total_contractual_repayment: Number(activeLoanA.total_contractual_repayment),
      },
      markPaidFromStart: true,
      portfolioBefore,
      todayIST: "2026-12-22",
    });

    expect(impact.dateChanged).toBe(false);
    expect(impact.changedFields).toHaveLength(1);
    expect(impact.changedFields[0].key).toBe("full_name");
    expect(impact.portfolio.diff.totalCollected).toBe(0);
    expect(impact.portfolio.diff.totalPending).toBe(0);
  });

  it("recalculates received, pending, and overall totals when start date moves forward with markPaidFromStart=true", () => {
    const impact = computeUserEditImpact({
      oldCustomer: baseCustomer,
      newCustomer: baseCustomer,
      oldLoan: activeLoanA,
      newLoan: {
        start_date: "2026-12-18", // 5 days elapsed: 18,19,20,21,22
        principal_amount: 40000,
        daily_installment: 1000,
        duration_days: 45,
        total_contractual_repayment: 45000,
      },
      markPaidFromStart: true,
      portfolioBefore,
      todayIST: "2026-12-22",
    });

    expect(impact.dateChanged).toBe(true);
    expect(impact.daysElapsedTillToday).toBe(5);
    expect(impact.oldDisbursedDate).toBe("2026-12-12");
    expect(impact.newDisbursedDate).toBe("2026-12-17");
    expect(impact.newReceived).toBe(5000);
    expect(impact.newPending).toBe(40000);
    expect(impact.portfolio.diff.totalCollected).toBe(-5000);
    expect(impact.portfolio.diff.totalPending).toBe(5000);
    expect(impact.disclaimerEn).toContain("1-day difference");
    expect(impact.disclaimerMr).toContain("1 दिवसाचा फरक");
  });

  it("sets received to 0 when collection start date moves to tomorrow (0 days elapsed)", () => {
    const impact = computeUserEditImpact({
      oldCustomer: baseCustomer,
      newCustomer: baseCustomer,
      oldLoan: activeLoanA,
      newLoan: {
        start_date: "2026-12-23",
        principal_amount: 40000,
        daily_installment: 1000,
        duration_days: 45,
        total_contractual_repayment: 45000,
      },
      markPaidFromStart: true,
      portfolioBefore,
      todayIST: "2026-12-22",
    });

    expect(impact.daysElapsedTillToday).toBe(0);
    expect(impact.newReceived).toBe(0);
    expect(impact.newPending).toBe(45000);
    expect(impact.portfolio.diff.totalCollected).toBe(-10000);
  });

  it("preserves valid in-range payments when markPaidFromStart=false", () => {
    const impact = computeUserEditImpact({
      oldCustomer: baseCustomer,
      newCustomer: baseCustomer,
      oldLoan: activeLoanA,
      newLoan: {
        start_date: "2026-12-18",
        principal_amount: 40000,
        daily_installment: 1000,
        duration_days: 45,
        total_contractual_repayment: 45000,
      },
      committedPayments: [
        { payment_date: "2026-12-16", amount: 1000 }, // outside -> excluded
        { payment_date: "2026-12-19", amount: 1000 }, // kept
        { payment_date: "2026-12-20", amount: 500 },  // kept (partial)
      ],
      markPaidFromStart: false,
      portfolioBefore,
      todayIST: "2026-12-22",
    });

    expect(impact.newReceived).toBe(1500);
    expect(impact.newPending).toBe(43500);
  });

  it("does not change overall portfolio totals when editing a superseded historical loan", () => {
    const impact = computeUserEditImpact({
      oldCustomer: baseCustomer,
      newCustomer: baseCustomer,
      oldLoan: activeLoanA,
      newLoan: {
        start_date: "2026-12-18",
        principal_amount: 99000,
        daily_installment: 2000,
        duration_days: 60,
        total_contractual_repayment: 120000,
      },
      markPaidFromStart: true,
      isSupersededLoan: true,
      portfolioBefore,
      todayIST: "2026-12-22",
    });

    expect(impact.portfolio.diff.totalDisbursed).toBe(0);
    expect(impact.portfolio.diff.totalCollected).toBe(0);
    expect(impact.disclaimerEn).toContain("NOT included in overall portfolio calculations");
  });
});

describe("Preclose & New Loan (Term #2) impact calculations", () => {
  const portfolioBefore = calculatePortfolioTotals([activeLoanA, otherCustomerLoan]);

  it("computes full preclosure impact cleanly", () => {
    const impact = computePrecloseImpact({
      customerName: "Ramesh Patil",
      loan: activeLoanA,
      closureDate: "2026-12-22",
      fullAmountReceived: true,
      settlementAmount: 35000,
      adjustmentAmount: 0,
      portfolioBefore,
    });

    expect(impact.isBalanced).toBe(true);
    expect(impact.newReceived).toBe(45000);
    expect(impact.portfolio.after.totalCollected).toBe(50000);
    expect(impact.portfolio.after.totalPending).toBe(17500);
    expect(impact.portfolio.after.dailyTarget).toBe(500);
    expect(impact.portfolio.after.activeLoansCount).toBe(1);
    expect(impact.disclaimerEn).toContain("PRECLOSED");
  });

  it("excludes previous closed Term #1 from totals when starting Term #2", () => {
    const closedTerm1: LoanLike = {
      ...activeLoanA,
      status: "PRECLOSED",
      total_actual_received: 45000,
      remaining_contractual_repayment: 0,
      closed_date: "2026-12-22",
    };
    const beforeWithClosed = calculatePortfolioTotals([closedTerm1, otherCustomerLoan]);
    expect(beforeWithClosed.totalDisbursed).toBe(60000); // 40k + 20k

    const newLoan = computeNewLoanImpact({
      customerName: "Ramesh Patil",
      nextTermNumber: 2,
      previousLatestLoan: closedTerm1,
      principalAmount: 50000,
      dailyInstallment: 1200,
      durationDays: 50,
      totalRepayment: 60000,
      disbursedDate: "2026-12-22",
      dailyCollectionStartDate: "2026-12-23",
      markPaidFromStart: true,
      portfolioBefore: beforeWithClosed,
      todayIST: "2026-12-22",
    });

    // Previous 40k loan replaced by new 50k loan -> +10k net disbursed
    expect(newLoan.portfolio.after.totalDisbursed).toBe(70000);
    expect(newLoan.portfolio.after.totalReceivable).toBe(82500);
    // Previous 45k received excluded; Term #2 starts tomorrow so ₹0 received -> total collected = 5k (cust-2 only)
    expect(newLoan.portfolio.after.totalCollected).toBe(5000);
    expect(newLoan.portfolio.after.totalPending).toBe(77500);
    expect(newLoan.portfolio.after.dailyTarget).toBe(1700);
    expect(newLoan.disclaimerEn).toContain("excluded from all totals");
    expect(newLoan.disclaimerMr).toContain("एकूण गणनेत धरले जाणार नाही");
  });
});

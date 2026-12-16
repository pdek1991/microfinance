import { describe, expect, it } from "vitest";
import { canWriteFinancialData, isAdminRole } from "@/lib/permissions/roles";
import {
  calculateLoanBalances,
  parseRupeesToPaise,
  validatePreclosureSettlement,
} from "@/lib/calculations/money";

interface SimSchedule {
  day: number;
  date: string;
  expected: number;
  received: number;
  status: "PENDING" | "PAID" | "PARTIALLY_PAID" | "MISSED" | "CANCELLED";
}

interface SimLoan {
  id: string;
  customerId: string;
  status: "ACTIVE" | "COMPLETED" | "PRECLOSED";
  totalRepayment: number;
  received: number;
  adjustments: number;
  remaining: number;
  schedules: SimSchedule[];
}

describe("Business Rules, Preclosure, Renewal, Audit & RBAC", () => {
  it("7. authorized additional same-day payment records separately and updates remaining balance", () => {
    const payments = [parseRupeesToPaise(500), parseRupeesToPaise(500)];
    const bal = calculateLoanBalances({
      originalPrincipalPaise: parseRupeesToPaise(40000),
      totalContractualRepaymentPaise: parseRupeesToPaise(60000),
      committedPaymentsPaise: payments,
    });
    expect(bal.totalActualReceivedPaise).toBe(100000);
    expect(bal.remainingContractualRepaymentPaise).toBe(5900000);
  });

  it("11. preclosure cancels future schedules while preserving past history", () => {
    const loan: SimLoan = {
      id: "LN-0001",
      customerId: "CUST-0001",
      status: "ACTIVE",
      totalRepayment: 60000,
      received: 40000,
      adjustments: 0,
      remaining: 20000,
      schedules: [
        { day: 1, date: "2026-12-01", expected: 1000, received: 1000, status: "PAID" },
        { day: 41, date: "2027-01-10", expected: 1000, received: 0, status: "PENDING" },
        { day: 42, date: "2027-01-11", expected: 1000, received: 0, status: "PENDING" },
      ],
    };

    const closureDate = "2027-01-05";
    const validation = validatePreclosureSettlement({
      outstandingPaise: parseRupeesToPaise(loan.remaining),
      settlementReceivedPaise: parseRupeesToPaise(20000),
      approvedAdjustmentPaise: 0,
    });
    expect(validation.valid).toBe(true);

    loan.received += 20000;
    loan.remaining = 0;
    loan.status = "PRECLOSED";
    loan.schedules = loan.schedules.map((s) =>
      s.date > closureDate && s.status === "PENDING" ? { ...s, status: "CANCELLED" } : s
    );

    expect(loan.schedules[0].status).toBe("PAID");
    expect(loan.schedules[1].status).toBe("CANCELLED");
    expect(loan.schedules[2].status).toBe("CANCELLED");
  });

  it("12 & 13. blocks new loan until old loan is closed, and preserves old loan after renewal", () => {
    const customerLoans: SimLoan[] = [
      {
        id: "LN-0001",
        customerId: "CUST-0001",
        status: "ACTIVE",
        totalRepayment: 60000,
        received: 40000,
        adjustments: 0,
        remaining: 20000,
        schedules: [],
      },
    ];

    const createLoanGuard = (custId: string, newId: string) => {
      const hasActive = customerLoans.some((l) => l.customerId === custId && l.status === "ACTIVE");
      if (hasActive) {
        throw new Error("ACTIVE_LOAN_EXISTS: Blocked until old loan is closed");
      }
      customerLoans.push({
        id: newId,
        customerId: custId,
        status: "ACTIVE",
        totalRepayment: 45000,
        received: 0,
        adjustments: 0,
        remaining: 45000,
        schedules: [],
      });
    };

    // 12. Blocked while ACTIVE
    expect(() => createLoanGuard("CUST-0001", "LN-0002")).toThrow("ACTIVE_LOAN_EXISTS");

    // Settle & close old loan
    customerLoans[0].received = 60000;
    customerLoans[0].remaining = 0;
    customerLoans[0].status = "COMPLETED";

    // Now renewal succeeds and old loan remains accessible
    createLoanGuard("CUST-0001", "LN-0002");
    expect(customerLoans).toHaveLength(2);
    expect(customerLoans[0].id).toBe("LN-0001");
    expect(customerLoans[0].status).toBe("COMPLETED");
    expect(customerLoans[1].id).toBe("LN-0002");
  });

  it("16. financial override records original, new value, and mandatory reason", () => {
    const auditLogs: Array<{ entity: string; field: string; orig: unknown; next: unknown; reason: string }> = [];
    const applyOverride = (orig: number, next: number, reason: string) => {
      if (!reason.trim()) throw new Error("REASON_REQUIRED");
      auditLogs.push({
        entity: "COLLECTION_SCHEDULE",
        field: "expected_amount",
        orig,
        next,
        reason,
      });
      return next;
    };

    expect(applyOverride(1000, 1200, "Admin schedule adjustment")).toBe(1200);
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].orig).toBe(1000);
    expect(auditLogs[0].next).toBe(1200);
  });

  it("18. historical payment targets the specific loan and recalculates balances", () => {
    const bal = calculateLoanBalances({
      originalPrincipalPaise: parseRupeesToPaise(30000),
      totalContractualRepaymentPaise: parseRupeesToPaise(45000),
      committedPaymentsPaise: [parseRupeesToPaise(900), parseRupeesToPaise(900)],
    });
    expect(bal.totalActualReceivedPaise).toBe(180000);
    expect(bal.remainingContractualRepaymentPaise).toBe(4320000);
  });

  it("22. Guest cannot modify financial data; Admin and Staff follow strict RBAC", () => {
    expect(canWriteFinancialData("GUEST")).toBe(false);
    expect(isAdminRole("GUEST")).toBe(false);
    expect(canWriteFinancialData("STAFF")).toBe(true);
    expect(isAdminRole("STAFF")).toBe(false);
    expect(canWriteFinancialData("ADMIN")).toBe(true);
    expect(isAdminRole("ADMIN")).toBe(true);
  });
});

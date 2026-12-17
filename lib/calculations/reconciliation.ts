import { paiseToRupeesNumber, parseRupeesToPaise } from "@/lib/calculations/money";
import type { LoanStatus } from "@/types/database";

export type MismatchSeverity = "MATCHED" | "SHORT" | "AHEAD" | "PRECLOSED" | "CANCELLED";

export interface LoanReconciliation {
  daysCompleted: number;
  expectedByDaysPaise: number;
  expectedByDaysRupees: number;
  actualReceivedPaise: number;
  actualReceivedRupees: number;
  differencePaise: number;
  differenceRupees: number;
  isMismatch: boolean;
  severity: MismatchSeverity;
}

function diffDaysInclusiveUTC(startISO: string, endISO: string): number {
  const [sy, sm, sd] = startISO.split("-").map((n) => Number.parseInt(n, 10));
  const [ey, em, ed] = endISO.split("-").map((n) => Number.parseInt(n, 10));
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

function minISO(a: string, b: string): string {
  return a <= b ? a : b;
}

/**
 * Checks whether (daysCompleted * dailyInstallment) matches totalActualReceived
 * from loan start_date up to todayIST (or expected_end_date / closed_date).
 */
export function calculateLoanReconciliation(
  loan: {
    start_date: string;
    expected_end_date: string;
    closed_date?: string | null;
    status: LoanStatus | string;
    daily_installment: number | string;
    duration_days: number;
    total_contractual_repayment: number | string;
    total_actual_received: number | string;
    total_approved_adjustments?: number | string;
  },
  todayIST: string
): LoanReconciliation {
  const actualReceivedPaise = parseRupeesToPaise(loan.total_actual_received ?? 0);
  const dailyPaise = parseRupeesToPaise(loan.daily_installment ?? 0);
  const contractualPaise = parseRupeesToPaise(loan.total_contractual_repayment ?? 0);
  const adjustmentsPaise = parseRupeesToPaise(loan.total_approved_adjustments ?? 0);

  if (loan.status === "CANCELLED") {
    return {
      daysCompleted: 0,
      expectedByDaysPaise: 0,
      expectedByDaysRupees: 0,
      actualReceivedPaise,
      actualReceivedRupees: paiseToRupeesNumber(actualReceivedPaise),
      differencePaise: 0,
      differenceRupees: 0,
      isMismatch: false,
      severity: "CANCELLED",
    };
  }

  let effectiveEnd = minISO(todayIST, loan.expected_end_date);
  if (loan.status === "PRECLOSED" && loan.closed_date) {
    effectiveEnd = minISO(effectiveEnd, loan.closed_date);
  } else if (loan.status === "COMPLETED" && loan.closed_date && actualReceivedPaise >= contractualPaise) {
    effectiveEnd = minISO(effectiveEnd, loan.closed_date);
  }

  const rawDays = todayIST < loan.start_date ? 0 : diffDaysInclusiveUTC(loan.start_date, effectiveEnd);
  const daysCompleted = Math.max(0, Math.min(Number(loan.duration_days) || 0, rawDays));
  const expectedByDaysPaise = daysCompleted * dailyPaise;

  if (loan.status === "PRECLOSED") {
    const settledPaise = actualReceivedPaise + adjustmentsPaise;
    const diff = settledPaise - contractualPaise;
    return {
      daysCompleted,
      expectedByDaysPaise,
      expectedByDaysRupees: paiseToRupeesNumber(expectedByDaysPaise),
      actualReceivedPaise,
      actualReceivedRupees: paiseToRupeesNumber(actualReceivedPaise),
      differencePaise: diff,
      differenceRupees: paiseToRupeesNumber(diff),
      isMismatch: diff !== 0,
      severity: diff === 0 ? "PRECLOSED" : diff < 0 ? "SHORT" : "AHEAD",
    };
  }

  const differencePaise = actualReceivedPaise - expectedByDaysPaise;
  const isMismatch = differencePaise !== 0;
  const severity: MismatchSeverity =
    differencePaise < 0 ? "SHORT" : differencePaise > 0 ? "AHEAD" : "MATCHED";

  return {
    daysCompleted,
    expectedByDaysPaise,
    expectedByDaysRupees: paiseToRupeesNumber(expectedByDaysPaise),
    actualReceivedPaise,
    actualReceivedRupees: paiseToRupeesNumber(actualReceivedPaise),
    differencePaise,
    differenceRupees: paiseToRupeesNumber(differencePaise),
    isMismatch,
    severity,
  };
}

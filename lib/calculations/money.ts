/**
 * Exact integer-paise financial arithmetic engine.
 * NEVER uses IEEE-754 floating-point math for monetary calculations.
 */

export function parseRupeesToPaise(value: number | string): number {
  const raw = typeof value === "number" ? value.toFixed(2) : String(value).trim();
  if (!raw) {
    throw new Error("INVALID_AMOUNT: Empty amount");
  }
  const normalized = raw.replace(/,/g, "").replace(/^₹\s*/, "");
  const match = /^(-)?(\d+)(?:\.(\d{1,2})\d*)?$/.exec(normalized);
  if (!match) {
    throw new Error(`INVALID_AMOUNT: Cannot parse "${value}" as INR`);
  }
  const sign = match[1] ? -1 : 1;
  const rupees = Number.parseInt(match[2], 10);
  const paiseStr = (match[3] ?? "").padEnd(2, "0").slice(0, 2);
  const paise = Number.parseInt(paiseStr || "0", 10);
  const total = sign * (rupees * 100 + paise);
  if (!Number.isSafeInteger(total)) {
    throw new Error("INVALID_AMOUNT: Amount exceeds safe integer range");
  }
  return total;
}

export function paiseToRupeesNumber(paise: number): number {
  if (!Number.isSafeInteger(paise)) {
    throw new Error("INVALID_AMOUNT: Paise must be a safe integer");
  }
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return Number(`${sign}${rupees}.${String(rem).padStart(2, "0")}`);
}

export function formatINR(value: number | string, showDecimals = false): string {
  const paise = typeof value === "number" && Number.isInteger(value) && Math.abs(value) >= 0
    ? parseRupeesToPaise(value)
    : parseRupeesToPaise(value);
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = new Intl.NumberFormat("en-IN").format(rupees);
  if (showDecimals || rem > 0) {
    return `${sign}₹${formattedRupees}.${String(rem).padStart(2, "0")}`;
  }
  return `${sign}₹${formattedRupees}`;
}

export function formatINRFromPaise(paise: number, showDecimals = false): string {
  if (!Number.isSafeInteger(paise)) {
    throw new Error("INVALID_AMOUNT: Paise must be an integer");
  }
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = new Intl.NumberFormat("en-IN").format(rupees);
  if (showDecimals || rem > 0) {
    return `${sign}₹${formattedRupees}.${String(rem).padStart(2, "0")}`;
  }
  return `${sign}₹${formattedRupees}`;
}

export interface PlanCalculationResult {
  originalPrincipalPaise: number;
  dailyInstallmentPaise: number;
  durationDays: number;
  totalContractualRepaymentPaise: number;
  contractualMarkupPaise: number;
}

export function calculateLoanPlanTotals(params: {
  principalRupees: number | string;
  dailyInstallmentRupees: number | string;
  durationDays: number;
}): PlanCalculationResult {
  const originalPrincipalPaise = parseRupeesToPaise(params.principalRupees);
  const dailyInstallmentPaise = parseRupeesToPaise(params.dailyInstallmentRupees);
  if (originalPrincipalPaise <= 0) {
    throw new Error("INVALID_AMOUNT: Principal must be positive");
  }
  if (dailyInstallmentPaise <= 0) {
    throw new Error("INVALID_AMOUNT: Daily installment must be positive");
  }
  if (!Number.isInteger(params.durationDays) || params.durationDays <= 0) {
    throw new Error("INVALID_DURATION: Duration days must be a positive integer");
  }

  const totalContractualRepaymentPaise = dailyInstallmentPaise * params.durationDays;
  const contractualMarkupPaise = totalContractualRepaymentPaise - originalPrincipalPaise;

  return {
    originalPrincipalPaise,
    dailyInstallmentPaise,
    durationDays: params.durationDays,
    totalContractualRepaymentPaise,
    contractualMarkupPaise,
  };
}

export interface LoanBalanceSummary {
  originalPrincipalPaise: number;
  totalContractualRepaymentPaise: number;
  totalActualReceivedPaise: number;
  totalApprovedAdjustmentsPaise: number;
  remainingContractualRepaymentPaise: number;
  overpaymentPaise: number;
}

export function calculateLoanBalances(params: {
  originalPrincipalPaise: number;
  totalContractualRepaymentPaise: number;
  committedPaymentsPaise: number[];
  approvedCreditAdjustmentsPaise?: number[];
  approvedDebitAdjustmentsPaise?: number[];
}): LoanBalanceSummary {
  const totalActualReceivedPaise = params.committedPaymentsPaise.reduce((acc, v) => acc + v, 0);
  const credits = (params.approvedCreditAdjustmentsPaise ?? []).reduce((acc, v) => acc + v, 0);
  const debits = (params.approvedDebitAdjustmentsPaise ?? []).reduce((acc, v) => acc + v, 0);
  const totalApprovedAdjustmentsPaise = Math.max(0, credits - debits);

  const rawRemaining =
    params.totalContractualRepaymentPaise - totalActualReceivedPaise - totalApprovedAdjustmentsPaise;

  return {
    originalPrincipalPaise: params.originalPrincipalPaise,
    totalContractualRepaymentPaise: params.totalContractualRepaymentPaise,
    totalActualReceivedPaise,
    totalApprovedAdjustmentsPaise,
    remainingContractualRepaymentPaise: Math.max(0, rawRemaining),
    overpaymentPaise: rawRemaining < 0 ? Math.abs(rawRemaining) : 0,
  };
}

export interface DailyScheduleEvaluation {
  expectedPaise: number;
  actualReceivedPaise: number;
  unpaidDailyAmountPaise: number;
  status: "PENDING" | "PAID" | "PARTIALLY_PAID" | "MISSED" | "CANCELLED" | "REVERSED";
}

export function evaluateDailyScheduleStatus(params: {
  expectedPaise: number;
  actualReceivedPaise: number;
  isMissedMarked?: boolean;
  isCancelled?: boolean;
  hasReversedWithZeroCommitted?: boolean;
}): DailyScheduleEvaluation {
  if (params.isCancelled) {
    return {
      expectedPaise: params.expectedPaise,
      actualReceivedPaise: params.actualReceivedPaise,
      unpaidDailyAmountPaise: 0,
      status: "CANCELLED",
    };
  }

  const unpaidDailyAmountPaise = Math.max(0, params.expectedPaise - params.actualReceivedPaise);

  if (params.actualReceivedPaise >= params.expectedPaise && params.expectedPaise > 0) {
    return {
      expectedPaise: params.expectedPaise,
      actualReceivedPaise: params.actualReceivedPaise,
      unpaidDailyAmountPaise: 0,
      status: "PAID",
    };
  }

  if (params.actualReceivedPaise > 0) {
    return {
      expectedPaise: params.expectedPaise,
      actualReceivedPaise: params.actualReceivedPaise,
      unpaidDailyAmountPaise,
      status: "PARTIALLY_PAID",
    };
  }

  if (params.isMissedMarked) {
    return {
      expectedPaise: params.expectedPaise,
      actualReceivedPaise: 0,
      unpaidDailyAmountPaise: params.expectedPaise,
      status: "MISSED",
    };
  }

  if (params.hasReversedWithZeroCommitted) {
    return {
      expectedPaise: params.expectedPaise,
      actualReceivedPaise: 0,
      unpaidDailyAmountPaise: params.expectedPaise,
      status: "REVERSED",
    };
  }

  return {
    expectedPaise: params.expectedPaise,
    actualReceivedPaise: 0,
    unpaidDailyAmountPaise: params.expectedPaise,
    status: "PENDING",
  };
}

export function validatePreclosureSettlement(params: {
  outstandingPaise: number;
  settlementReceivedPaise: number;
  approvedAdjustmentPaise: number;
  adjustmentReason?: string | null;
}): { valid: boolean; errorCode?: "INVALID_AMOUNT" | "BALANCE_MISMATCH" | "ADJUSTMENT_REASON_REQUIRED" } {
  if (params.settlementReceivedPaise < 0 || params.approvedAdjustmentPaise < 0) {
    return { valid: false, errorCode: "INVALID_AMOUNT" };
  }
  if (params.settlementReceivedPaise + params.approvedAdjustmentPaise !== params.outstandingPaise) {
    return { valid: false, errorCode: "BALANCE_MISMATCH" };
  }
  if (params.approvedAdjustmentPaise > 0 && !params.adjustmentReason?.trim()) {
    return { valid: false, errorCode: "ADJUSTMENT_REASON_REQUIRED" };
  }
  return { valid: true };
}

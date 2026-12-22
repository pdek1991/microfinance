import { addDaysISO, formatDateDDMMYYYY } from "@/lib/calculations/date";
import {
  formatINR,
  paiseToRupeesNumber,
  parseRupeesToPaise,
} from "@/lib/calculations/money";
import type { LoanStatus } from "@/types/database";

/**
 * Loan Given Date vs Daily Collection Start Date Rule:
 * Loan is given 1 day BEFORE daily collection starts.
 * Example: Loan given on 22/12/2026 -> Daily collection starts on 23/12/2026.
 * In DB, `loans.start_date` stores the Daily Collection Start Date.
 */
export function getLoanDisbursedDate(dailyCollectionStartDate: string): string {
  return addDaysISO(dailyCollectionStartDate, -1);
}

export function getCollectionStartFromDisbursedDate(disbursedDate: string): string {
  return addDaysISO(disbursedDate, 1);
}

export interface LoanLike {
  id: string;
  customer_id: string;
  term_number?: number | null;
  status: LoanStatus | string;
  principal_amount: number | string;
  daily_installment: number | string;
  duration_days: number;
  total_contractual_repayment: number | string;
  total_actual_received: number | string;
  total_approved_adjustments?: number | string | null;
  remaining_contractual_repayment: number | string;
  start_date: string;
  expected_end_date: string;
  closed_date?: string | null;
  created_at?: string | null;
}

export interface PortfolioTotals {
  totalDisbursed: number;
  totalReceivable: number;
  totalCollected: number;
  totalPending: number;
  dailyTarget: number;
  activeLoansCount: number;
}

/**
 * Latest-Loan-Only Calculation Rule:
 * For each customer, ONLY their latest non-cancelled loan (highest term_number,
 * tie-broken by created_at desc / id) participates in financial calculations.
 * Earlier closed loans remain strictly for history/tracking and are excluded from all totals.
 */
export function filterLatestLoansForCalculation<T extends LoanLike>(loans: T[]): {
  activeCalculationLoans: T[];
  supersededLoanIds: Set<string>;
} {
  const nonCancelled = loans.filter((l) => l.status !== "CANCELLED");
  const latestByCustomer = new Map<string, T>();
  const supersededLoanIds = new Set<string>();

  for (const loan of nonCancelled) {
    const existing = latestByCustomer.get(loan.customer_id);
    if (!existing) {
      latestByCustomer.set(loan.customer_id, loan);
      continue;
    }

    const loanTerm = Number(loan.term_number ?? 1);
    const existingTerm = Number(existing.term_number ?? 1);

    let loanIsNewer = false;
    if (loanTerm !== existingTerm) {
      loanIsNewer = loanTerm > existingTerm;
    } else if (loan.status === "ACTIVE" && existing.status !== "ACTIVE") {
      loanIsNewer = true;
    } else if (loan.status !== "ACTIVE" && existing.status === "ACTIVE") {
      loanIsNewer = false;
    } else if (loan.created_at && existing.created_at && loan.created_at !== existing.created_at) {
      loanIsNewer = loan.created_at > existing.created_at;
    } else {
      loanIsNewer = loan.start_date > existing.start_date;
    }

    if (loanIsNewer) {
      supersededLoanIds.add(existing.id);
      latestByCustomer.set(loan.customer_id, loan);
    } else {
      supersededLoanIds.add(loan.id);
    }
  }

  return {
    activeCalculationLoans: Array.from(latestByCustomer.values()),
    supersededLoanIds,
  };
}

export function calculatePortfolioTotals<T extends LoanLike>(loans: T[]): PortfolioTotals {
  const { activeCalculationLoans } = filterLatestLoansForCalculation(loans);
  let disbursedPaise = 0;
  let receivablePaise = 0;
  let collectedPaise = 0;
  let pendingPaise = 0;
  let dailyTargetPaise = 0;
  let activeLoansCount = 0;

  for (const loan of activeCalculationLoans) {
    disbursedPaise += parseRupeesToPaise(loan.principal_amount ?? 0);
    receivablePaise += parseRupeesToPaise(loan.total_contractual_repayment ?? 0);
    collectedPaise += parseRupeesToPaise(loan.total_actual_received ?? 0);
    if (loan.status === "ACTIVE") {
      activeLoansCount += 1;
      pendingPaise += parseRupeesToPaise(loan.remaining_contractual_repayment ?? 0);
      dailyTargetPaise += parseRupeesToPaise(loan.daily_installment ?? 0);
    }
  }

  return {
    totalDisbursed: paiseToRupeesNumber(disbursedPaise),
    totalReceivable: paiseToRupeesNumber(receivablePaise),
    totalCollected: paiseToRupeesNumber(collectedPaise),
    totalPending: paiseToRupeesNumber(pendingPaise),
    dailyTarget: paiseToRupeesNumber(dailyTargetPaise),
    activeLoansCount,
  };
}

export function countElapsedDaysInclusive(startISO: string, endISO: string, maxDays: number): number {
  const [sy, sm, sd] = startISO.split("-").map((n) => Number.parseInt(n, 10));
  const [ey, em, ed] = endISO.split("-").map((n) => Number.parseInt(n, 10));
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0;
  const raw = Math.floor((endMs - startMs) / 86_400_000) + 1;
  return Math.max(0, Math.min(maxDays, raw));
}

export interface ChangedFieldItem {
  key: string;
  labelEn: string;
  labelMr: string;
  oldValue: string;
  newValue: string;
}

export interface PortfolioDelta {
  before: PortfolioTotals;
  after: PortfolioTotals;
  diff: PortfolioTotals;
}

function buildPortfolioDelta(before: PortfolioTotals, after: PortfolioTotals): PortfolioDelta {
  return {
    before,
    after,
    diff: {
      totalDisbursed: paiseToRupeesNumber(
        parseRupeesToPaise(after.totalDisbursed) - parseRupeesToPaise(before.totalDisbursed)
      ),
      totalReceivable: paiseToRupeesNumber(
        parseRupeesToPaise(after.totalReceivable) - parseRupeesToPaise(before.totalReceivable)
      ),
      totalCollected: paiseToRupeesNumber(
        parseRupeesToPaise(after.totalCollected) - parseRupeesToPaise(before.totalCollected)
      ),
      totalPending: paiseToRupeesNumber(
        parseRupeesToPaise(after.totalPending) - parseRupeesToPaise(before.totalPending)
      ),
      dailyTarget: paiseToRupeesNumber(
        parseRupeesToPaise(after.dailyTarget) - parseRupeesToPaise(before.dailyTarget)
      ),
      activeLoansCount: after.activeLoansCount - before.activeLoansCount,
    },
  };
}

export interface UserEditImpactResult {
  changedFields: ChangedFieldItem[];
  dateChanged: boolean;
  dailyChanged: boolean;
  oldDisbursedDate: string | null;
  newDisbursedDate: string | null;
  oldStartDate: string | null;
  newStartDate: string | null;
  oldEndDate: string | null;
  newEndDate: string | null;
  daysElapsedTillToday: number;
  oldReceived: number;
  newReceived: number;
  oldPending: number;
  newPending: number;
  newStatus: string | null;
  isSupersededLoan: boolean;
  portfolio: PortfolioDelta;
  disclaimerEn: string;
  disclaimerMr: string;
}

export function computeUserEditImpact(params: {
  oldCustomer: {
    full_name: string;
    mobile_number?: string | null;
    address?: string | null;
    reference_id?: string | null;
    notes?: string | null;
    status: string;
  };
  newCustomer: {
    full_name: string;
    mobile_number?: string | null;
    address?: string | null;
    reference_id?: string | null;
    notes?: string | null;
    status: string;
  };
  oldLoan?: LoanLike & { notes?: string | null } | null;
  newLoan?: {
    start_date: string;
    principal_amount: number;
    daily_installment: number;
    duration_days: number;
    total_contractual_repayment: number;
    notes?: string | null;
  } | null;
  /** Committed payments on the old loan (for accurate preserved-amount preview when date changes without auto-mark) */
  committedPayments?: Array<{ payment_date: string; amount: number | string }>;
  markPaidFromStart: boolean;
  syncPastPaymentsToNewDaily?: boolean;
  isSupersededLoan?: boolean;
  portfolioBefore: PortfolioTotals;
  todayIST: string;
}): UserEditImpactResult {
  const {
    oldCustomer,
    newCustomer,
    oldLoan,
    newLoan,
    committedPayments = [],
    markPaidFromStart,
    syncPastPaymentsToNewDaily = false,
    isSupersededLoan = false,
    portfolioBefore,
    todayIST,
  } = params;

  const changedFields: ChangedFieldItem[] = [];
  const pushIfChanged = (
    key: string,
    labelEn: string,
    labelMr: string,
    oldVal: string,
    newVal: string
  ) => {
    if (oldVal !== newVal) {
      changedFields.push({ key, labelEn, labelMr, oldValue: oldVal || "-", newValue: newVal || "-" });
    }
  };

  pushIfChanged("full_name", "Customer Name", "ग्राहकाचे नाव", oldCustomer.full_name.trim(), newCustomer.full_name.trim());
  pushIfChanged("mobile_number", "Mobile Number", "मोबाईल क्र.", (oldCustomer.mobile_number ?? "").trim(), (newCustomer.mobile_number ?? "").trim());
  pushIfChanged("address", "Address", "पत्ता", (oldCustomer.address ?? "").trim(), (newCustomer.address ?? "").trim());
  pushIfChanged("reference_id", "Reference", "संदर्भ", (oldCustomer.reference_id ?? "").trim(), (newCustomer.reference_id ?? "").trim());
  pushIfChanged("customer_notes", "Customer Notes", "ग्राहक टीप", (oldCustomer.notes ?? "").trim(), (newCustomer.notes ?? "").trim());
  pushIfChanged("customer_status", "Customer Status", "ग्राहक स्थिती", oldCustomer.status, newCustomer.status);

  if (!oldLoan || !newLoan) {
    const portfolio = buildPortfolioDelta(portfolioBefore, portfolioBefore);
    return {
      changedFields,
      dateChanged: false,
      dailyChanged: false,
      oldDisbursedDate: null,
      newDisbursedDate: null,
      oldStartDate: null,
      newStartDate: null,
      oldEndDate: null,
      newEndDate: null,
      daysElapsedTillToday: 0,
      oldReceived: 0,
      newReceived: 0,
      oldPending: 0,
      newPending: 0,
      newStatus: null,
      isSupersededLoan: false,
      portfolio,
      disclaimerEn:
        changedFields.length > 0
          ? `Confirming will update ${changedFields.length} customer profile field(s) for ${newCustomer.full_name}. Financial totals and payment history will NOT change.`
          : "No fields were changed.",
      disclaimerMr:
        changedFields.length > 0
          ? `निश्चित केल्यावर ${newCustomer.full_name} यांची ${changedFields.length} ग्राहक माहिती अद्ययावत होईल. कोणत्याही आर्थिक रकमा किंवा वसुली नोंदी बदलणार नाहीत.`
          : "कोणतेही बदल केलेले नाहीत.",
    };
  }

  const oldDisbursedDate = getLoanDisbursedDate(oldLoan.start_date);
  const newDisbursedDate = getLoanDisbursedDate(newLoan.start_date);
  const oldEndDate = oldLoan.expected_end_date;
  const newEndDate = addDaysISO(newLoan.start_date, newLoan.duration_days - 1);
  const dateChanged = oldLoan.start_date !== newLoan.start_date;

  const oldPrincipalPaise = parseRupeesToPaise(oldLoan.principal_amount);
  const newPrincipalPaise = parseRupeesToPaise(newLoan.principal_amount);
  const oldDailyPaise = parseRupeesToPaise(oldLoan.daily_installment);
  const newDailyPaise = parseRupeesToPaise(newLoan.daily_installment);
  const oldTotalPaise = parseRupeesToPaise(oldLoan.total_contractual_repayment);
  const newTotalPaise = parseRupeesToPaise(newLoan.total_contractual_repayment);
  const oldReceivedPaise = parseRupeesToPaise(oldLoan.total_actual_received);
  const adjustmentsPaise = parseRupeesToPaise(oldLoan.total_approved_adjustments ?? 0);
  const oldPendingPaise = oldLoan.status === "ACTIVE" ? parseRupeesToPaise(oldLoan.remaining_contractual_repayment) : 0;
  const dailyChanged = oldDailyPaise !== newDailyPaise;

  pushIfChanged(
    "disbursed_date",
    "Loan Given Date (1 day before collection)",
    "कर्ज दिलेला दिनांक (वसुलीच्या 1 दिवस आधी)",
    formatDateDDMMYYYY(oldDisbursedDate),
    formatDateDDMMYYYY(newDisbursedDate)
  );
  pushIfChanged(
    "start_date",
    "Daily Collection Start Date",
    "दैनिक वसुली सुरुवात दिनांक",
    formatDateDDMMYYYY(oldLoan.start_date),
    formatDateDDMMYYYY(newLoan.start_date)
  );
  pushIfChanged(
    "expected_end_date",
    "Expected Completion Date",
    "अपेक्षित पूर्ण दिनांक",
    formatDateDDMMYYYY(oldEndDate),
    formatDateDDMMYYYY(newEndDate)
  );
  pushIfChanged("principal_amount", "Principal Disbursed", "वितरित मुद्दल", formatINR(oldLoan.principal_amount), formatINR(newLoan.principal_amount));
  pushIfChanged("daily_installment", "Daily Collection", "दैनिक हप्ता", formatINR(oldLoan.daily_installment), formatINR(newLoan.daily_installment));
  pushIfChanged("duration_days", "Duration (Days)", "कालावधी (दिवस)", `${oldLoan.duration_days} days`, `${newLoan.duration_days} days`);
  pushIfChanged("total_contractual_repayment", "Total Receivable", "एकूण येणे रक्कम", formatINR(oldLoan.total_contractual_repayment), formatINR(newLoan.total_contractual_repayment));
  pushIfChanged("loan_notes", "Loan Notes", "कर्ज टीप", (oldLoan.notes ?? "").trim(), (newLoan.notes ?? "").trim());

  const daysElapsedTillToday = countElapsedDaysInclusive(newLoan.start_date, todayIST, newLoan.duration_days);

  let newReceivedPaise = oldReceivedPaise;
  if (dateChanged) {
    if (markPaidFromStart) {
      newReceivedPaise = daysElapsedTillToday * newDailyPaise;
    } else if (committedPayments.length > 0) {
      newReceivedPaise = committedPayments
        .filter((p) => p.payment_date >= newLoan.start_date && p.payment_date <= newEndDate)
        .reduce((acc, p) => acc + parseRupeesToPaise(p.amount), 0);
    } else {
      // Fallback estimate when individual payment dates aren't supplied
      newReceivedPaise = Math.min(oldReceivedPaise, daysElapsedTillToday * newDailyPaise);
    }
  } else if (syncPastPaymentsToNewDaily && dailyChanged) {
    newReceivedPaise = daysElapsedTillToday * newDailyPaise;
  }

  const rawNewRemainingPaise = Math.max(0, newTotalPaise - newReceivedPaise - adjustmentsPaise);

  let newStatus = String(oldLoan.status);
  if (oldLoan.status === "ACTIVE" || oldLoan.status === "COMPLETED") {
    if (rawNewRemainingPaise === 0 || newEndDate < todayIST) {
      newStatus = "COMPLETED";
    } else {
      newStatus = "ACTIVE";
    }
  }
  const newPendingPaise = newStatus === "ACTIVE" ? rawNewRemainingPaise : 0;

  pushIfChanged("total_actual_received", "Total Received Till Date", "आजपर्यंत एकूण जमा रक्कम", formatINRFromPaiseSafe(oldReceivedPaise), formatINRFromPaiseSafe(newReceivedPaise));
  pushIfChanged("remaining_contractual_repayment", "Pending Balance", "बाकी रक्कम", formatINRFromPaiseSafe(oldPendingPaise), formatINRFromPaiseSafe(newPendingPaise));
  pushIfChanged("status", "Loan Status", "कर्ज स्थिती", String(oldLoan.status), newStatus);

  // Portfolio impact (ONLY if this loan is the customer's latest loan used in calculations)
  let portfolioAfter = { ...portfolioBefore };
  if (!isSupersededLoan) {
    const oldActiveCount = oldLoan.status === "ACTIVE" ? 1 : 0;
    const newActiveCount = newStatus === "ACTIVE" ? 1 : 0;
    const oldDailyTarget = oldLoan.status === "ACTIVE" ? oldDailyPaise : 0;
    const newDailyTarget = newStatus === "ACTIVE" ? newDailyPaise : 0;

    portfolioAfter = {
      totalDisbursed: paiseToRupeesNumber(
        parseRupeesToPaise(portfolioBefore.totalDisbursed) - oldPrincipalPaise + newPrincipalPaise
      ),
      totalReceivable: paiseToRupeesNumber(
        parseRupeesToPaise(portfolioBefore.totalReceivable) - oldTotalPaise + newTotalPaise
      ),
      totalCollected: paiseToRupeesNumber(
        parseRupeesToPaise(portfolioBefore.totalCollected) - oldReceivedPaise + newReceivedPaise
      ),
      totalPending: paiseToRupeesNumber(
        parseRupeesToPaise(portfolioBefore.totalPending) - oldPendingPaise + newPendingPaise
      ),
      dailyTarget: paiseToRupeesNumber(
        parseRupeesToPaise(portfolioBefore.dailyTarget) - oldDailyTarget + newDailyTarget
      ),
      activeLoansCount: portfolioBefore.activeLoansCount - oldActiveCount + newActiveCount,
    };
  }

  const newReceived = paiseToRupeesNumber(newReceivedPaise);
  const oldReceived = paiseToRupeesNumber(oldReceivedPaise);
  const newPending = paiseToRupeesNumber(newPendingPaise);
  const oldPending = paiseToRupeesNumber(oldPendingPaise);

  let disclaimerEn: string;
  let disclaimerMr: string;

  if (dateChanged) {
    const paidChoiceEn = markPaidFromStart
      ? `Daily collections from ${formatDateDDMMYYYY(newLoan.start_date)} till today (${daysElapsedTillToday} day(s)) will be marked as RECEIVED (${formatINR(newReceived)}).`
      : `Existing valid payments inside the new date range are kept and unpaid dates remain PENDING (Total received till date: ${formatINR(newReceived)}).`;
    const paidChoiceMr = markPaidFromStart
      ? `${formatDateDDMMYYYY(newLoan.start_date)} पासून आजपर्यंतचे (${daysElapsedTillToday} दिवस) दैनिक हप्ते जमा (Received) म्हणून नोंदवले जातील (${formatINR(newReceived)}).`
      : `नवीन तारखांच्या मर्यादेतील वैध जमा रक्कम कायम राहील व उर्वरित दिवस प्रलंबित राहतील (आजपर्यंत एकूण जमा: ${formatINR(newReceived)}).`;

    const scopeEn = isSupersededLoan
      ? ` Note: This is a previous/closed loan term kept for history tracking only and is NOT included in overall portfolio calculations.`
      : ` All amounts — user's received amount, pending balance, overall disbursed, receivable, and total collected — will be updated after confirmation.`;
    const scopeMr = isSupersededLoan
      ? ` नोंद: हे मागील/बंद कर्ज फक्त इतिहासासाठी असून एकूण गणनेत समाविष्ट नाही.`
      : ` पुष्टीनंतर एकूण जमा, बाकी, एकूण वितरित व एकूण वसुली या सर्व रकमा आपोआप अपडेट होतील.`;

    disclaimerEn = `This user's daily collection start date changed from ${formatDateDDMMYYYY(oldLoan.start_date)} to ${formatDateDDMMYYYY(newLoan.start_date)}. Remember: Loan given date and daily collection start date have a 1-day difference (Loan given on ${formatDateDDMMYYYY(newDisbursedDate)}, daily collection starts next day ${formatDateDDMMYYYY(newLoan.start_date)}). ${paidChoiceEn}${scopeEn}`;
    disclaimerMr = `या ग्राहकाची दैनिक वसुली सुरू होण्याची तारीख ${formatDateDDMMYYYY(oldLoan.start_date)} वरून ${formatDateDDMMYYYY(newLoan.start_date)} अशी बदलली आहे. लक्षात ठेवा: कर्ज दिलेला दिनांक व दैनिक वसुली सुरुवात दिनांक यात 1 दिवसाचा फरक असतो (कर्ज दिले: ${formatDateDDMMYYYY(newDisbursedDate)}, दैनिक वसुली सुरू: ${formatDateDDMMYYYY(newLoan.start_date)}). ${paidChoiceMr}${scopeMr}`;
  } else if (isSupersededLoan) {
    disclaimerEn = `You are editing a previous/closed loan term. This loan is kept for history tracking only and is NOT included in overall portfolio calculations. Confirming will update only this historical record and audit log.`;
    disclaimerMr = `तुम्ही मागील/बंद कर्ज टर्म बदलत आहात. हे कर्ज फक्त इतिहासासाठी असून एकूण गणनेत समाविष्ट नाही. पुष्टीनंतर फक्त ही ऐतिहासिक नोंद व ऑडिट लॉग अपडेट होईल.`;
  } else {
    disclaimerEn = `Confirming will update ${newCustomer.full_name}'s details (${changedFields.length} change(s)). All loan calculations — disbursed (${formatINR(newLoan.principal_amount)}), receivable (${formatINR(newLoan.total_contractual_repayment)}), received till date (${formatINR(newReceived)}), pending (${formatINR(newPending)}), and overall portfolio totals — will update automatically and be logged in the audit trail.`;
    disclaimerMr = `निश्चित केल्यावर ${newCustomer.full_name} यांची माहिती (${changedFields.length} बदल) अद्ययावत होईल. वितरित मुद्दल (${formatINR(newLoan.principal_amount)}), एकूण येणे (${formatINR(newLoan.total_contractual_repayment)}), आजपर्यंत जमा (${formatINR(newReceived)}), बाकी (${formatINR(newPending)}) व एकूण सर्व टोटल्स आपोआप अपडेट होतील व ऑडिट लॉगमध्ये नोंद होईल.`;
  }

  return {
    changedFields,
    dateChanged,
    dailyChanged,
    oldDisbursedDate,
    newDisbursedDate,
    oldStartDate: oldLoan.start_date,
    newStartDate: newLoan.start_date,
    oldEndDate,
    newEndDate,
    daysElapsedTillToday,
    oldReceived,
    newReceived,
    oldPending,
    newPending,
    newStatus,
    isSupersededLoan,
    portfolio: buildPortfolioDelta(portfolioBefore, portfolioAfter),
    disclaimerEn,
    disclaimerMr,
  };
}

function formatINRFromPaiseSafe(paise: number): string {
  return formatINR(paiseToRupeesNumber(paise));
}

export function computePrecloseImpact(params: {
  customerName: string;
  loan: LoanLike;
  closureDate: string;
  fullAmountReceived: boolean;
  settlementAmount: number;
  adjustmentAmount: number;
  portfolioBefore: PortfolioTotals;
}) {
  const pendingPaise = parseRupeesToPaise(params.loan.remaining_contractual_repayment);
  const settlementPaise = parseRupeesToPaise(params.settlementAmount);
  const adjustmentPaise = parseRupeesToPaise(params.adjustmentAmount);
  const oldReceivedPaise = parseRupeesToPaise(params.loan.total_actual_received);
  const newReceivedPaise = oldReceivedPaise + settlementPaise;
  const oldDailyPaise = params.loan.status === "ACTIVE" ? parseRupeesToPaise(params.loan.daily_installment) : 0;

  const isBalanced = settlementPaise + adjustmentPaise === pendingPaise;
  const after: PortfolioTotals = {
    ...params.portfolioBefore,
    totalCollected: paiseToRupeesNumber(
      parseRupeesToPaise(params.portfolioBefore.totalCollected) + settlementPaise
    ),
    totalPending: paiseToRupeesNumber(
      Math.max(0, parseRupeesToPaise(params.portfolioBefore.totalPending) - pendingPaise)
    ),
    dailyTarget: paiseToRupeesNumber(
      Math.max(0, parseRupeesToPaise(params.portfolioBefore.dailyTarget) - oldDailyPaise)
    ),
    activeLoansCount: Math.max(0, params.portfolioBefore.activeLoansCount - (params.loan.status === "ACTIVE" ? 1 : 0)),
  };

  const disclaimerEn = params.fullAmountReceived
    ? `You confirmed that the full remaining amount (${formatINR(params.settlementAmount)}) has been received from ${params.customerName}. This loan will be marked as PRECLOSED (Closed — Money Received), future pending schedules after ${formatDateDDMMYYYY(params.closureDate)} will be cancelled, and overall collected/pending totals will update immediately.`
    : `${params.customerName}'s loan will be PRECLOSED with ${formatINR(params.settlementAmount)} received and ${formatINR(params.adjustmentAmount)} waiver/adjustment. Future pending schedules after ${formatDateDDMMYYYY(params.closureDate)} will be cancelled and overall totals will update immediately.`;

  const disclaimerMr = params.fullAmountReceived
    ? `तुम्ही पुष्टी केली आहे की ${params.customerName} यांच्याकडून संपूर्ण बाकी रक्कम (${formatINR(params.settlementAmount)}) जमा झाली आहे. हे कर्ज "मुदतपूर्व बंद (रक्कम जमा)" म्हणून चिन्हांकित केले जाईल, ${formatDateDDMMYYYY(params.closureDate)} नंतरचे पुढील प्रलंबित हप्ते रद्द होतील आणि एकूण वसुली/बाकी रकमा त्वरित अपडेट होतील.`
    : `${params.customerName} यांचे कर्ज ${formatINR(params.settlementAmount)} जमा व ${formatINR(params.adjustmentAmount)} सवलत/समायोजनासह मुदतपूर्व बंद होईल. ${formatDateDDMMYYYY(params.closureDate)} नंतरचे पुढील हप्ते रद्द होतील व एकूण रकमा अपडेट होतील.`;

  return {
    isBalanced,
    oldReceived: paiseToRupeesNumber(oldReceivedPaise),
    newReceived: paiseToRupeesNumber(newReceivedPaise),
    pendingBefore: paiseToRupeesNumber(pendingPaise),
    pendingAfter: 0,
    portfolio: buildPortfolioDelta(params.portfolioBefore, after),
    disclaimerEn,
    disclaimerMr,
  };
}

export function computeNewLoanImpact(params: {
  customerName: string;
  nextTermNumber: number;
  previousLatestLoan?: LoanLike | null;
  principalAmount: number;
  dailyInstallment: number;
  durationDays: number;
  totalRepayment: number;
  disbursedDate: string;
  dailyCollectionStartDate: string;
  markPaidFromStart: boolean;
  portfolioBefore: PortfolioTotals;
  todayIST: string;
}) {
  const newPrincipalPaise = parseRupeesToPaise(params.principalAmount);
  const newDailyPaise = parseRupeesToPaise(params.dailyInstallment);
  const newTotalPaise = parseRupeesToPaise(params.totalRepayment);
  const expectedEndDate = addDaysISO(params.dailyCollectionStartDate, params.durationDays - 1);
  const daysElapsed = countElapsedDaysInclusive(params.dailyCollectionStartDate, params.todayIST, params.durationDays);
  const newReceivedPaise = params.markPaidFromStart ? daysElapsed * newDailyPaise : 0;
  const newPendingPaise = Math.max(0, newTotalPaise - newReceivedPaise);
  const newStatus = newPendingPaise === 0 || expectedEndDate < params.todayIST ? "COMPLETED" : "ACTIVE";

  // Previous latest loan moves to history-only (excluded from portfolio totals!)
  const prev = params.previousLatestLoan;
  const prevPrincipalPaise = prev ? parseRupeesToPaise(prev.principal_amount) : 0;
  const prevTotalPaise = prev ? parseRupeesToPaise(prev.total_contractual_repayment) : 0;
  const prevReceivedPaise = prev ? parseRupeesToPaise(prev.total_actual_received) : 0;
  const prevPendingPaise = prev && prev.status === "ACTIVE" ? parseRupeesToPaise(prev.remaining_contractual_repayment) : 0;
  const prevDailyPaise = prev && prev.status === "ACTIVE" ? parseRupeesToPaise(prev.daily_installment) : 0;
  const prevActiveCount = prev && prev.status === "ACTIVE" ? 1 : 0;

  const after: PortfolioTotals = {
    totalDisbursed: paiseToRupeesNumber(
      parseRupeesToPaise(params.portfolioBefore.totalDisbursed) - prevPrincipalPaise + newPrincipalPaise
    ),
    totalReceivable: paiseToRupeesNumber(
      parseRupeesToPaise(params.portfolioBefore.totalReceivable) - prevTotalPaise + newTotalPaise
    ),
    totalCollected: paiseToRupeesNumber(
      parseRupeesToPaise(params.portfolioBefore.totalCollected) - prevReceivedPaise + newReceivedPaise
    ),
    totalPending: paiseToRupeesNumber(
      Math.max(0, parseRupeesToPaise(params.portfolioBefore.totalPending) - prevPendingPaise + (newStatus === "ACTIVE" ? newPendingPaise : 0))
    ),
    dailyTarget: paiseToRupeesNumber(
      Math.max(0, parseRupeesToPaise(params.portfolioBefore.dailyTarget) - prevDailyPaise + (newStatus === "ACTIVE" ? newDailyPaise : 0))
    ),
    activeLoansCount: params.portfolioBefore.activeLoansCount - prevActiveCount + (newStatus === "ACTIVE" ? 1 : 0),
  };

  const prevNoteEn = prev
    ? ` Previous loan Term #${prev.term_number ?? 1} (${formatINR(prev.principal_amount)}) will stay in history for tracking ONLY and will be excluded from all totals & calculations.`
    : "";
  const prevNoteMr = prev
    ? ` मागील कर्ज Term #${prev.term_number ?? 1} (${formatINR(prev.principal_amount)}) फक्त इतिहासासाठी जतन केले जाईल आणि कोणत्याही एकूण गणनेत धरले जाणार नाही.`
    : "";

  const startPayEn =
    daysElapsed > 0
      ? params.markPaidFromStart
        ? ` Daily payments for ${daysElapsed} day(s) from ${formatDateDDMMYYYY(params.dailyCollectionStartDate)} till today will be marked received (${formatINR(paiseToRupeesNumber(newReceivedPaise))}).`
        : ` Daily payments from ${formatDateDDMMYYYY(params.dailyCollectionStartDate)} will stay pending.`
      : ` Daily collection starts on ${formatDateDDMMYYYY(params.dailyCollectionStartDate)} (0 days elapsed till today, ₹0 received so far).`;

  const startPayMr =
    daysElapsed > 0
      ? params.markPaidFromStart
        ? ` ${formatDateDDMMYYYY(params.dailyCollectionStartDate)} पासून आजपर्यंतचे ${daysElapsed} दिवसांचे हप्ते जमा नोंदवले जातील (${formatINR(paiseToRupeesNumber(newReceivedPaise))}).`
        : ` ${formatDateDDMMYYYY(params.dailyCollectionStartDate)} पासूनचे हप्ते प्रलंबित राहतील.`
      : ` दैनिक वसुली ${formatDateDDMMYYYY(params.dailyCollectionStartDate)} पासून सुरू होईल (आजपर्यंत 0 दिवस, जमा ₹0).`;

  return {
    expectedEndDate,
    daysElapsed,
    newReceived: paiseToRupeesNumber(newReceivedPaise),
    newPending: paiseToRupeesNumber(newStatus === "ACTIVE" ? newPendingPaise : 0),
    newStatus,
    portfolio: buildPortfolioDelta(params.portfolioBefore, after),
    disclaimerEn: `A new loan Term #${params.nextTermNumber} of ${formatINR(params.principalAmount)} (Total receivable ${formatINR(params.totalRepayment)}, ${params.durationDays} days × ${formatINR(params.dailyInstallment)}/day) will start for ${params.customerName}. Loan given date: ${formatDateDDMMYYYY(params.disbursedDate)}; Daily collection starts: ${formatDateDDMMYYYY(params.dailyCollectionStartDate)}.${startPayEn}${prevNoteEn}`,
    disclaimerMr: `${params.customerName} यांच्यासाठी नवीन कर्ज Term #${params.nextTermNumber} मुद्दल ${formatINR(params.principalAmount)} (एकूण येणे ${formatINR(params.totalRepayment)}, ${params.durationDays} दिवस × ${formatINR(params.dailyInstallment)}/दिवस) सुरू होईल. कर्ज दिले: ${formatDateDDMMYYYY(params.disbursedDate)}; दैनिक वसुली सुरू: ${formatDateDDMMYYYY(params.dailyCollectionStartDate)}.${startPayMr}${prevNoteMr}`,
  };
}

import { addDaysISO, parseFlexibleDateToISO } from "@/lib/calculations/date";
import { paiseToRupeesNumber, parseRupeesToPaise } from "@/lib/calculations/money";
import { countElapsedDaysInclusive } from "@/lib/calculations/user-edit-preview";
import { compareMarathiNames } from "@/lib/names/marathi-match";
import type { LoanPlan } from "@/types/database";

export const SAMPLE_BULK_CSV = `name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection,recovery_amount,mobile,address,notes
Suresh Patil,2026-12-10,2026-12-11,40000,60,1000,60000,9876543210,Pune,60 days plan
Mahesh Jadhav,15/12/2026,16/12/2026,20000,45,500,22500,9822001122,Nashik,New customer
Sunita More,2026-12-22,,30000,60,600,,9911223344,Satara,Auto daily date & recovery`;

export interface ParsedBulkRow {
  rowNumber: number;
  rowKey: string;
  rawLine: string;
  name: string;
  loanStartDate: string;
  dailyCollectionStartDate: string;
  loanAmount: number;
  loanTenure: number;
  perDayCollection: number;
  recoveryAmount: number;
  mobile: string;
  address: string;
  notes: string;
  isBackDated: boolean;
  daysElapsedTillToday: number;
  estimatedPaidIfMarked: number;
  matchedPlan: {
    id: string;
    plan_uid: string;
    name: string;
    matchType: "EXACT" | "TENURE_DAILY";
  } | null;
  errors: string[];
  warnings: string[];
  isDuplicateInCsv: boolean;
}

export interface BulkParseResult {
  headers: string[];
  rows: ParsedBulkRow[];
  headerError: string | null;
  hasErrors: boolean;
}

const HEADER_ALIASES: Record<string, keyof NormalizedHeaderMap> = {
  name: "name",
  customername: "name",
  fullname: "name",
  customer: "name",
  username: "name",
  user: "name",

  loanstartdate: "loan_start_date",
  startdate: "loan_start_date",
  loangivendate: "loan_start_date",
  givendate: "loan_start_date",
  disburseddate: "loan_start_date",
  disbursementdate: "loan_start_date",

  dailycollectionstartdate: "daily_collection_start_date",
  collectionstartdate: "daily_collection_start_date",
  dailystartdate: "daily_collection_start_date",
  collectiondate: "daily_collection_start_date",

  loanamount: "loan_amount",
  principal: "loan_amount",
  principalamount: "loan_amount",
  totalamountgiven: "loan_amount",
  amountgiven: "loan_amount",
  amount: "loan_amount",

  loantenure: "loan_tenure",
  tenure: "loan_tenure",
  duration: "loan_tenure",
  durationdays: "loan_tenure",
  days: "loan_tenure",

  perdaycollection: "per_day_collection",
  dailycollection: "per_day_collection",
  dailyinstallment: "per_day_collection",
  dailyamount: "per_day_collection",
  perday: "per_day_collection",
  daily: "per_day_collection",

  recoveryamount: "recovery_amount",
  totalrecovery: "recovery_amount",
  totalrepayment: "recovery_amount",
  totalreceivable: "recovery_amount",
  repayable: "recovery_amount",
  totalcontractualrepayment: "recovery_amount",

  mobile: "mobile",
  mobilenumber: "mobile",
  phone: "mobile",

  address: "address",
  location: "address",

  notes: "notes",
  remarks: "notes",
  note: "notes",
};

interface NormalizedHeaderMap {
  name?: number;
  loan_start_date?: number;
  daily_collection_start_date?: number;
  loan_amount?: number;
  loan_tenure?: number;
  per_day_collection?: number;
  recovery_amount?: number;
  mobile?: number;
  address?: number;
  notes?: number;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * RFC-4180 compliant single-line CSV tokenizer supporting quoted commas & escaped quotes.
 */
export function tokenizeCsvLine(line: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      tokens.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  tokens.push(current.trim());
  return tokens;
}

function parsePositiveNumber(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").replace(/^₹\s*/, "").trim();
  if (!cleaned) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

export function matchLoanPlanForRow(
  plans: LoanPlan[],
  params: { loanAmount: number; loanTenure: number; perDayCollection: number }
): ParsedBulkRow["matchedPlan"] {
  const activePlans = plans.filter((p) => p.is_active);
  const amountPaise = parseRupeesToPaise(params.loanAmount);
  const dailyPaise = parseRupeesToPaise(params.perDayCollection);

  const exact = activePlans.find(
    (p) =>
      Number(p.duration_days) === params.loanTenure &&
      parseRupeesToPaise(p.daily_installment) === dailyPaise &&
      (Number(p.principal_amount) === 0 || parseRupeesToPaise(p.principal_amount) === amountPaise)
  );
  if (exact) {
    return { id: exact.id, plan_uid: exact.plan_uid, name: exact.name, matchType: "EXACT" };
  }

  const byTenureDaily = activePlans.find(
    (p) =>
      Number(p.duration_days) === params.loanTenure &&
      parseRupeesToPaise(p.daily_installment) === dailyPaise
  );
  if (byTenureDaily) {
    return {
      id: byTenureDaily.id,
      plan_uid: byTenureDaily.plan_uid,
      name: byTenureDaily.name,
      matchType: "TENURE_DAILY",
    };
  }

  return null;
}

export function parseBulkLoansCsv(
  csvText: string,
  plans: LoanPlan[],
  todayIST: string
): BulkParseResult {
  const rawLines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    return {
      headers: [],
      rows: [],
      headerError: "CSV data is empty. Please paste header + at least one user row.",
      hasErrors: true,
    };
  }

  const rawHeaders = tokenizeCsvLine(rawLines[0]);
  const headerMap: NormalizedHeaderMap = {};
  rawHeaders.forEach((h, idx) => {
    const alias = HEADER_ALIASES[normalizeHeaderKey(h)];
    if (alias && headerMap[alias] === undefined) {
      headerMap[alias] = idx;
    }
  });

  const missing: string[] = [];
  if (headerMap.name === undefined) missing.push("name");
  if (headerMap.loan_amount === undefined) missing.push("loan_amount");
  if (headerMap.loan_tenure === undefined) missing.push("loan_tenure");
  if (headerMap.per_day_collection === undefined) missing.push("per_day_collection");
  if (headerMap.loan_start_date === undefined && headerMap.daily_collection_start_date === undefined) {
    missing.push("loan_start_date or daily_collection_start_date");
  }

  if (missing.length > 0) {
    return {
      headers: rawHeaders,
      rows: [],
      headerError: `Missing required CSV column(s): ${missing.join(", ")}. Expected format: name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection,recovery_amount,mobile,address,notes`,
      hasErrors: true,
    };
  }

  if (rawLines.length < 2) {
    return {
      headers: rawHeaders,
      rows: [],
      headerError: "CSV has only headers. Please add at least one customer loan row.",
      hasErrors: true,
    };
  }

  const seenNames: Array<{ name: string; rowNumber: number }> = [];
  const rows: ParsedBulkRow[] = [];

  for (let i = 1; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const cols = tokenizeCsvLine(rawLine);
    const errors: string[] = [];
    const warnings: string[] = [];
    const rowNumber = i; // 1-based data row number

    const getCol = (idx?: number) => (idx !== undefined && idx < cols.length ? cols[idx].trim() : "");

    if (cols.length < 4) {
      errors.push(`Too few columns (${cols.length}). Expected at least ${Math.min(rawHeaders.length, 6)} columns.`);
    }

    const name = getCol(headerMap.name);
    if (!name || name.length < 2) {
      errors.push("Invalid or missing customer name (min 2 characters).");
    }

    const loanAmountRaw = getCol(headerMap.loan_amount);
    const loanAmount = parsePositiveNumber(loanAmountRaw);
    if (loanAmount === null) {
      errors.push(`Invalid loan_amount "${loanAmountRaw}". Must be a positive number.`);
    }

    const tenureRaw = getCol(headerMap.loan_tenure);
    const tenureNum = /^\d+$/.test(tenureRaw) ? Number.parseInt(tenureRaw, 10) : NaN;
    const loanTenure = Number.isInteger(tenureNum) && tenureNum >= 1 && tenureNum <= 3650 ? tenureNum : null;
    if (loanTenure === null) {
      errors.push(`Invalid loan_tenure "${tenureRaw}". Must be a whole number of days (1-3650).`);
    }

    const dailyRaw = getCol(headerMap.per_day_collection);
    const perDayCollection = parsePositiveNumber(dailyRaw);
    if (perDayCollection === null) {
      errors.push(`Invalid per_day_collection "${dailyRaw}". Must be a positive number.`);
    }

    const recoveryRaw = getCol(headerMap.recovery_amount);
    let recoveryAmount: number | null = null;
    if (recoveryRaw) {
      recoveryAmount = parsePositiveNumber(recoveryRaw);
      if (recoveryAmount === null) {
        errors.push(`Invalid recovery_amount "${recoveryRaw}". Leave blank to auto-calculate or enter positive number.`);
      }
    } else if (perDayCollection !== null && loanTenure !== null) {
      recoveryAmount = paiseToRupeesNumber(parseRupeesToPaise(perDayCollection) * loanTenure);
    }

    const loanStartRaw = getCol(headerMap.loan_start_date);
    const dailyStartRaw = getCol(headerMap.daily_collection_start_date);
    let loanStartDate = loanStartRaw ? parseFlexibleDateToISO(loanStartRaw) : null;
    let dailyCollectionStartDate = dailyStartRaw ? parseFlexibleDateToISO(dailyStartRaw) : null;

    if (loanStartRaw && !loanStartDate) {
      errors.push(`Invalid loan_start_date "${loanStartRaw}". Use YYYY-MM-DD or DD/MM/YYYY.`);
    }
    if (dailyStartRaw && !dailyCollectionStartDate) {
      errors.push(`Invalid daily_collection_start_date "${dailyStartRaw}". Use YYYY-MM-DD or DD/MM/YYYY.`);
    }

    if (!loanStartDate && !dailyCollectionStartDate && !loanStartRaw && !dailyStartRaw) {
      errors.push("Provide at least loan_start_date or daily_collection_start_date.");
    } else if (loanStartDate && !dailyCollectionStartDate && !dailyStartRaw) {
      dailyCollectionStartDate = addDaysISO(loanStartDate, 1);
      warnings.push("Daily collection start date auto-set to +1 day from loan start date.");
    } else if (!loanStartDate && dailyCollectionStartDate && !loanStartRaw) {
      loanStartDate = addDaysISO(dailyCollectionStartDate, -1);
      warnings.push("Loan start date auto-set to -1 day before daily collection start date.");
    }

    if (loanStartDate && dailyCollectionStartDate && dailyCollectionStartDate < loanStartDate) {
      errors.push("daily_collection_start_date cannot be earlier than loan_start_date.");
    }

    const mobile = getCol(headerMap.mobile);
    const address = getCol(headerMap.address);
    const notes = getCol(headerMap.notes);

    let isDuplicateInCsv = false;
    if (name.length >= 2) {
      const dupEntry = seenNames.find((s) => {
        const cmp = compareMarathiNames(name, s.name);
        return cmp.confidence === "EXACT" || cmp.confidence === "HIGH";
      });
      if (dupEntry) {
        isDuplicateInCsv = true;
        errors.push(`Duplicate Marathi name in CSV (matches row #${dupEntry.rowNumber} "${dupEntry.name}"). Process separately.`);
      } else {
        seenNames.push({ name, rowNumber });
      }
    }

    const safeDailyStart = dailyCollectionStartDate ?? "";
    const safeLoanStart = loanStartDate ?? "";
    const safeTenure = loanTenure ?? 0;
    const safeDaily = perDayCollection ?? 0;
    const safeAmount = loanAmount ?? 0;
    const safeRecovery = recoveryAmount ?? 0;

    const isBackDated = Boolean(safeDailyStart && safeDailyStart <= todayIST) || Boolean(safeLoanStart && safeLoanStart < todayIST);
    const daysElapsedTillToday =
      safeDailyStart && safeTenure > 0
        ? countElapsedDaysInclusive(safeDailyStart, todayIST, safeTenure)
        : 0;
    const estimatedPaidIfMarked =
      daysElapsedTillToday > 0 && safeDaily > 0
        ? paiseToRupeesNumber(daysElapsedTillToday * parseRupeesToPaise(safeDaily))
        : 0;

    const matchedPlan =
      safeAmount > 0 && safeTenure > 0 && safeDaily > 0
        ? matchLoanPlanForRow(plans, {
            loanAmount: safeAmount,
            loanTenure: safeTenure,
            perDayCollection: safeDaily,
          })
        : null;

    rows.push({
      rowNumber,
      rowKey: `row-${rowNumber}`,
      rawLine,
      name,
      loanStartDate: safeLoanStart,
      dailyCollectionStartDate: safeDailyStart,
      loanAmount: safeAmount,
      loanTenure: safeTenure,
      perDayCollection: safeDaily,
      recoveryAmount: safeRecovery,
      mobile,
      address,
      notes,
      isBackDated,
      daysElapsedTillToday,
      estimatedPaidIfMarked,
      matchedPlan,
      errors,
      warnings,
      isDuplicateInCsv,
    });
  }

  return {
    headers: rawHeaders,
    rows,
    headerError: null,
    hasErrors: rows.some((r) => r.errors.length > 0),
  };
}

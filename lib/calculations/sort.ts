import { addDaysISO } from "@/lib/calculations/date";

export interface LoanSortFields {
  start_date?: string | null;
  registration_date?: string | null;
  created_at?: string | null;
  loan_code?: string | null;
  customer_code?: string | null;
  full_name?: string | null;
  id?: string | null;
}

const MISSING_DATE = "9999-12-31";

function effectiveCollectionStartDate(item: LoanSortFields): string {
  if (item.start_date) return item.start_date;
  if (item.registration_date) return addDaysISO(item.registration_date, 1);
  return MISSING_DATE;
}

function compareNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Shared ascending comparator by loan disbursement date / daily collection start date.
 * Because disbursed_date is always (start_date - 1 day), sorting ascending by start_date
 * guarantees the oldest loan is at the top and the latest loan/customer is at the bottom.
 */
export function compareByLoanStartDateAsc(a: LoanSortFields, b: LoanSortFields): number {
  const dateA = effectiveCollectionStartDate(a);
  const dateB = effectiveCollectionStartDate(b);
  if (dateA !== dateB) {
    return dateA < dateB ? -1 : 1;
  }

  if (a.created_at && b.created_at && a.created_at !== b.created_at) {
    return a.created_at < b.created_at ? -1 : 1;
  }

  const loanCodeA = a.loan_code ?? "";
  const loanCodeB = b.loan_code ?? "";
  if (loanCodeA && loanCodeB && loanCodeA !== loanCodeB) {
    return compareNatural(loanCodeA, loanCodeB);
  }

  const custCodeA = a.customer_code ?? "";
  const custCodeB = b.customer_code ?? "";
  if (custCodeA && custCodeB && custCodeA !== custCodeB) {
    return compareNatural(custCodeA, custCodeB);
  }

  const nameA = a.full_name ?? "";
  const nameB = b.full_name ?? "";
  if (nameA !== nameB) {
    return nameA.localeCompare(nameB);
  }

  return (a.id ?? "").localeCompare(b.id ?? "");
}

export function extractJoinedLoan<T>(loans: T | T[] | null | undefined): T | null {
  if (!loans) return null;
  return Array.isArray(loans) ? (loans[0] ?? null) : loans;
}

export function extractJoinedCustomer<T>(customers: T | T[] | null | undefined): T | null {
  if (!customers) return null;
  return Array.isArray(customers) ? (customers[0] ?? null) : customers;
}

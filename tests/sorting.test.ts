import { describe, expect, it } from "vitest";
import { compareByLoanStartDateAsc, extractJoinedCustomer, extractJoinedLoan } from "@/lib/calculations/sort";

describe("compareByLoanStartDateAsc", () => {
  it("orders loans ascending by daily collection start_date so latest loan is at bottom", () => {
    const loans = [
      { id: "3", loan_code: "LN-0003", start_date: "2026-12-23", full_name: "Latest" },
      { id: "1", loan_code: "LN-0001", start_date: "2026-11-01", full_name: "Oldest" },
      { id: "2", loan_code: "LN-0002", start_date: "2026-12-10", full_name: "Middle" },
    ];

    loans.sort(compareByLoanStartDateAsc);
    expect(loans.map((l) => l.loan_code)).toEqual(["LN-0001", "LN-0002", "LN-0003"]);
    expect(loans[loans.length - 1].full_name).toBe("Latest");
  });

  it("aligns customers without loans using registration_date (disbursed date) + 1 day", () => {
    const items = [
      { id: "a", start_date: "2026-12-15", full_name: "Loan on 14th (start 15th)" },
      { id: "b", registration_date: "2026-12-20", full_name: "Registered 20th (start 21st)" },
      { id: "c", registration_date: "2026-12-10", full_name: "Registered 10th (start 11th)" },
    ];

    items.sort(compareByLoanStartDateAsc);
    expect(items.map((x) => x.id)).toEqual(["c", "a", "b"]);
  });

  it("places records with missing dates at the bottom", () => {
    const items = [
      { id: "missing", full_name: "No Date" },
      { id: "dated", start_date: "2026-12-01", full_name: "Has Date" },
    ];

    items.sort(compareByLoanStartDateAsc);
    expect(items.map((x) => x.id)).toEqual(["dated", "missing"]);
  });

  it("breaks same-date ties by created_at asc, then numeric loan_code, customer_code, full_name, id", () => {
    const sameDateByCreatedAt = [
      { id: "2", start_date: "2026-12-10", created_at: "2026-12-10T10:05:00Z", loan_code: "LN-0001" },
      { id: "1", start_date: "2026-12-10", created_at: "2026-12-10T10:00:00Z", loan_code: "LN-0009" },
    ];
    sameDateByCreatedAt.sort(compareByLoanStartDateAsc);
    expect(sameDateByCreatedAt.map((x) => x.id)).toEqual(["1", "2"]);

    const sameDateByLoanCode = [
      { id: "10", start_date: "2026-12-10", loan_code: "LN-0010" },
      { id: "2", start_date: "2026-12-10", loan_code: "LN-0002" },
    ];
    sameDateByLoanCode.sort(compareByLoanStartDateAsc);
    expect(sameDateByLoanCode.map((x) => x.loan_code)).toEqual(["LN-0002", "LN-0010"]);

    const sameDateByCustCode = [
      { id: "10", start_date: "2026-12-10", customer_code: "CUST-0010" },
      { id: "2", start_date: "2026-12-10", customer_code: "CUST-0002" },
    ];
    sameDateByCustCode.sort(compareByLoanStartDateAsc);
    expect(sameDateByCustCode.map((x) => x.customer_code)).toEqual(["CUST-0002", "CUST-0010"]);

    const sameDateByName = [
      { id: "b", start_date: "2026-12-10", full_name: "Zoya" },
      { id: "a", start_date: "2026-12-10", full_name: "Amit" },
    ];
    sameDateByName.sort(compareByLoanStartDateAsc);
    expect(sameDateByName.map((x) => x.full_name)).toEqual(["Amit", "Zoya"]);
  });

  it("extracts joined Supabase single or array relations safely", () => {
    expect(extractJoinedLoan({ loan_code: "LN-1" })).toEqual({ loan_code: "LN-1" });
    expect(extractJoinedLoan([{ loan_code: "LN-2" }])).toEqual({ loan_code: "LN-2" });
    expect(extractJoinedLoan([])).toBeNull();
    expect(extractJoinedLoan(null)).toBeNull();

    expect(extractJoinedCustomer({ full_name: "A" })).toEqual({ full_name: "A" });
    expect(extractJoinedCustomer([{ full_name: "B" }])).toEqual({ full_name: "B" });
    expect(extractJoinedCustomer(undefined)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  matchLoanPlanForRow,
  parseBulkLoansCsv,
  SAMPLE_BULK_CSV,
  tokenizeCsvLine,
} from "@/lib/bulk/csv-parser";
import type { LoanPlan } from "@/types/database";

const mockPlans: LoanPlan[] = [
  {
    id: "plan-1",
    plan_uid: "LP60D0001",
    plan_code: "P60_40K",
    name: "60 Days 40K Plan",
    name_mr: "60 दिवस 40K योजना",
    duration_days: 60,
    principal_amount: 40000,
    daily_installment: 1000,
    total_contractual_repayment: 60000,
    is_active: true,
    created_by: null,
    updated_by: null,
    created_at: "",
    updated_at: "",
  },
  {
    id: "plan-2",
    plan_uid: "LP45D0002",
    plan_code: "P45_20K",
    name: "45 Days 20K Plan",
    name_mr: "45 दिवस 20K योजना",
    duration_days: 45,
    principal_amount: 20000,
    daily_installment: 500,
    total_contractual_repayment: 22500,
    is_active: true,
    created_by: null,
    updated_by: null,
    created_at: "",
    updated_at: "",
  },
];

describe("Bulk CSV parser & plan matcher", () => {
  it("tokenizes quoted commas properly", () => {
    const tokens = tokenizeCsvLine('Rahul,"Pune, MH",40000,60');
    expect(tokens).toEqual(["Rahul", "Pune, MH", "40000", "60"]);
  });

  it("parses SAMPLE_BULK_CSV cleanly with zero errors", () => {
    const res = parseBulkLoansCsv(SAMPLE_BULK_CSV, mockPlans, "2026-12-22");
    expect(res.headerError).toBeNull();
    expect(res.hasErrors).toBe(false);
    expect(res.rows).toHaveLength(3);

    // Row 1: exact match 60d 40k 1000/day, back-dated from 2026-12-11 -> 12 days through 2026-12-22
    expect(res.rows[0].name).toBe("Suresh Patil");
    expect(res.rows[0].loanStartDate).toBe("2026-12-10");
    expect(res.rows[0].dailyCollectionStartDate).toBe("2026-12-11");
    expect(res.rows[0].daysElapsedTillToday).toBe(12);
    expect(res.rows[0].estimatedPaidIfMarked).toBe(12000);
    expect(res.rows[0].isBackDated).toBe(true);
    expect(res.rows[0].matchedPlan?.plan_uid).toBe("LP60D0001");

    // Row 2: DD/MM/YYYY format
    expect(res.rows[1].loanStartDate).toBe("2026-12-15");
    expect(res.rows[1].dailyCollectionStartDate).toBe("2026-12-16");
    expect(res.rows[1].matchedPlan?.plan_uid).toBe("LP45D0002");

    // Row 3: auto-derived daily_collection_start_date (+1 day) & recovery_amount (600 * 60 = 36000)
    expect(res.rows[2].loanStartDate).toBe("2026-12-22");
    expect(res.rows[2].dailyCollectionStartDate).toBe("2026-12-23");
    expect(res.rows[2].recoveryAmount).toBe(36000);
    expect(res.rows[2].daysElapsedTillToday).toBe(0);
    expect(res.rows[2].matchedPlan).toBeNull();
  });

  it("auto-derives loan_start_date when only daily_collection_start_date is given", () => {
    const csv = `name,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection
Anil Deshmukh,2026-12-20,20000,45,500`;
    const res = parseBulkLoansCsv(csv, mockPlans, "2026-12-22");
    expect(res.hasErrors).toBe(false);
    expect(res.rows[0].loanStartDate).toBe("2026-12-19");
    expect(res.rows[0].dailyCollectionStartDate).toBe("2026-12-20");
    expect(res.rows[0].recoveryAmount).toBe(22500);
  });

  it("flags header errors when required columns are missing", () => {
    const res = parseBulkLoansCsv("name,amount\nRamesh,5000", mockPlans, "2026-12-22");
    expect(res.hasErrors).toBe(true);
    expect(res.headerError).toContain("Missing required CSV column");
  });

  it("flags row errors for invalid date, daily before loan start, and duplicate names in CSV", () => {
    const csv = `name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection
Test User,2026-12-20,2026-12-18,20000,45,500
Test User,bad-date,,0,0,-100`;
    const res = parseBulkLoansCsv(csv, mockPlans, "2026-12-22");
    expect(res.hasErrors).toBe(true);
    expect(res.rows[0].errors.join(" ")).toContain("cannot be earlier");
    expect(res.rows[1].isDuplicateInCsv).toBe(true);
    expect(res.rows[1].errors.join(" ")).toContain("Invalid loan_amount");
    expect(res.rows[1].errors.join(" ")).toContain("Invalid loan_tenure");
    expect(res.rows[1].errors.join(" ")).toContain("Invalid per_day_collection");
    expect(res.rows[1].errors.join(" ")).toContain("Invalid loan_start_date");
  });

  it("matches plan by tenure + daily fallback when principal differs", () => {
    const match = matchLoanPlanForRow(mockPlans, {
      loanAmount: 38000,
      loanTenure: 60,
      perDayCollection: 1000,
    });
    expect(match?.plan_uid).toBe("LP60D0001");
    expect(match?.matchType).toBe("TENURE_DAILY");
  });
});

import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST, addDaysISO } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const todayIST = getTodayIST();

    const fromDate = searchParams.get("from") || addDaysISO(todayIST, -13);
    const toDate = searchParams.get("to") || todayIST;
    const customerId = searchParams.get("customerId");
    const loanId = searchParams.get("loanId");

    // Ensure schedules are up to date for all active loans
    await admin.rpc("generate_daily_schedules", {
      p_loan_id: null,
      p_actor_id: null,
    });

    // 1. Customers count
    const { count: totalCustomers } = await admin
      .from("customers")
      .select("id", { count: "exact", head: true })
      .eq("status", "ACTIVE");

    // 2. Loans summary
    let loansQuery = admin.from("loans").select("*");
    if (customerId) loansQuery = loansQuery.eq("customer_id", customerId);
    if (loanId) loansQuery = loansQuery.eq("id", loanId);
    const { data: loans } = await loansQuery;

    const allLoans = (loans ?? []).filter((l) => l.status !== "CANCELLED");
    const openLoansList = allLoans.filter((l) => l.status === "ACTIVE");
    const completedLoans = allLoans.filter((l) => l.status === "COMPLETED").length;
    const preclosedLoans = allLoans.filter((l) => l.status === "PRECLOSED").length;

    const principalDisbursed = allLoans.reduce((acc, l) => acc + Number(l.principal_amount), 0);
    const dailyRecoveryTarget = openLoansList.reduce(
      (acc, l) => acc + Number(l.daily_installment),
      0
    );
    const contractualRepaymentAmount = allLoans.reduce(
      (acc, l) => acc + Number(l.total_contractual_repayment),
      0
    );
    const actualCollectionReceived = allLoans.reduce(
      (acc, l) => acc + Number(l.total_actual_received),
      0
    );
    const remainingContractualRepayment = openLoansList.reduce(
      (acc, l) => acc + Number(l.remaining_contractual_repayment),
      0
    );

    // 3. Schedules in range + today's snapshot
    let schedQuery = admin
      .from("collection_schedules")
      .select(
        "id, scheduled_date, expected_amount, actual_received_amount, status, loan_id, customer_id"
      )
      .gte("scheduled_date", fromDate)
      .lte("scheduled_date", toDate);
    if (customerId) schedQuery = schedQuery.eq("customer_id", customerId);
    if (loanId) schedQuery = schedQuery.eq("loan_id", loanId);
    const { data: schedules } = await schedQuery;

    let todayExpectedCollection = 0;
    let todayActualCollection = 0;
    let tq = admin
      .from("collection_schedules")
      .select("expected_amount, actual_received_amount, status")
      .eq("scheduled_date", todayIST);
    if (customerId) tq = tq.eq("customer_id", customerId);
    if (loanId) tq = tq.eq("loan_id", loanId);
    const { data: tRows } = await tq;

    todayExpectedCollection = (tRows ?? [])
      .filter((s) => s.status !== "CANCELLED")
      .reduce((acc, s) => acc + Number(s.expected_amount), 0);
    todayActualCollection = (tRows ?? []).reduce(
      (acc, s) => acc + Number(s.actual_received_amount),
      0
    );
    const notReceivedTodayCount = (tRows ?? []).filter((s) => s.status === "MISSED").length;

    // 4. Not Received (MISSED) highlights across active loans
    const { data: missedRows } = await admin
      .from("collection_schedules")
      .select(
        "id, loan_id, customer_id, scheduled_date, expected_amount, loans!inner(loan_code, status), customers(customer_code, full_name)"
      )
      .eq("status", "MISSED")
      .eq("loans.status", "ACTIVE")
      .order("scheduled_date", { ascending: false })
      .limit(30);

    const notReceivedItems = (missedRows ?? []).map((m) => {
      const lObj = Array.isArray(m.loans) ? m.loans[0] : m.loans;
      const cObj = Array.isArray(m.customers) ? m.customers[0] : m.customers;
      return {
        schedule_id: m.id,
        loan_id: m.loan_id,
        loan_code: lObj?.loan_code ?? "-",
        customer_id: m.customer_id,
        customer_name: cObj?.full_name ?? "-",
        customer_code: cObj?.customer_code ?? "-",
        scheduled_date: m.scheduled_date,
        expected_amount: Number(m.expected_amount),
      };
    });

    const partialCount = (schedules ?? []).filter((s) => s.status === "PARTIALLY_PAID").length;

    // 5. Unapproved days check (last 30 days up to todayIST)
    const lookbackStart = addDaysISO(todayIST, -30);
    const [{ data: activeScheds }, { data: approvals }] = await Promise.all([
      admin
        .from("collection_schedules")
        .select(
          "scheduled_date, expected_amount, actual_received_amount, status, loans!inner(status)"
        )
        .gte("scheduled_date", lookbackStart)
        .lte("scheduled_date", todayIST)
        .eq("loans.status", "ACTIVE")
        .neq("status", "CANCELLED"),
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status")
        .gte("collection_date", lookbackStart)
        .lte("collection_date", todayIST),
    ]);

    const approvedDates = new Set(
      (approvals ?? []).filter((a) => a.status === "APPROVED").map((a) => a.collection_date)
    );

    const unapprovedMap = new Map<
      string,
      { date: string; activeCount: number; expectedTotal: number; collectedTotal: number; status: "PENDING" }
    >();
    for (const s of activeScheds ?? []) {
      if (approvedDates.has(s.scheduled_date)) continue;
      if (s.scheduled_date < todayIST && s.status !== "PENDING") continue;
      const entry = unapprovedMap.get(s.scheduled_date) ?? {
        date: s.scheduled_date,
        activeCount: 0,
        expectedTotal: 0,
        collectedTotal: 0,
        status: "PENDING" as const,
      };
      entry.activeCount += 1;
      entry.expectedTotal += Number(s.expected_amount);
      entry.collectedTotal += Number(s.actual_received_amount);
      unapprovedMap.set(s.scheduled_date, entry);
    }

    const unapprovedDays = Array.from(unapprovedMap.values()).sort((a, b) =>
      b.date.localeCompare(a.date)
    );

    // 6. Daily trend aggregation
    const trendMap = new Map<string, { date: string; expected: number; actual: number }>();
    for (const s of schedules ?? []) {
      const entry = trendMap.get(s.scheduled_date) ?? {
        date: s.scheduled_date,
        expected: 0,
        actual: 0,
      };
      if (s.status !== "CANCELLED") {
        entry.expected += Number(s.expected_amount);
      }
      entry.actual += Number(s.actual_received_amount);
      trendMap.set(s.scheduled_date, entry);
    }
    const dailyTrends = Array.from(trendMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    return NextResponse.json({
      todayIST,
      kpis: {
        totalCustomers: totalCustomers ?? 0,
        totalLoansCount: allLoans.length,
        openLoansCount: openLoansList.length,
        completedLoans,
        preclosedLoans,
        principalDisbursed,
        dailyRecoveryTarget,
        contractualRepaymentAmount,
        actualCollectionReceived,
        remainingContractualRepayment,
        todayExpectedCollection,
        todayActualCollection,
        notReceivedTodayCount,
        notReceivedTotalCount: notReceivedItems.length,
        partialCount,
      },
      notReceivedItems,
      unapprovedDays,
      dailyTrends,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

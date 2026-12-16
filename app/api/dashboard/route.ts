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

    const allLoans = loans ?? [];
    const activeLoansList = allLoans.filter((l) => l.status === "ACTIVE");
    const completedLoans = allLoans.filter((l) => l.status === "COMPLETED").length;
    const preclosedLoans = allLoans.filter((l) => l.status === "PRECLOSED").length;

    const principalDisbursed = allLoans
      .filter((l) => l.status !== "CANCELLED")
      .reduce((acc, l) => acc + Number(l.principal_amount), 0);
    const contractualRepaymentAmount = allLoans
      .filter((l) => l.status !== "CANCELLED")
      .reduce((acc, l) => acc + Number(l.total_contractual_repayment), 0);
    const actualCollectionReceived = allLoans.reduce(
      (acc, l) => acc + Number(l.total_actual_received),
      0
    );
    const remainingContractualRepayment = activeLoansList.reduce(
      (acc, l) => acc + Number(l.remaining_contractual_repayment),
      0
    );

    // 3. Today's schedules & missed/partial counts
    let schedQuery = admin
      .from("collection_schedules")
      .select("scheduled_date, expected_amount, actual_received_amount, status, loan_id")
      .gte("scheduled_date", fromDate)
      .lte("scheduled_date", toDate);
    if (customerId) schedQuery = schedQuery.eq("customer_id", customerId);
    if (loanId) schedQuery = schedQuery.eq("loan_id", loanId);
    const { data: schedules } = await schedQuery;

    const todayScheds = (schedules ?? []).filter((s) => s.scheduled_date === todayIST);
    // Also fetch today specifically if outside custom range
    let todayExpectedCollection = todayScheds
      .filter((s) => s.status !== "CANCELLED")
      .reduce((acc, s) => acc + Number(s.expected_amount), 0);
    let todayActualCollection = todayScheds.reduce(
      (acc, s) => acc + Number(s.actual_received_amount),
      0
    );

    if (todayIST < fromDate || todayIST > toDate) {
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
    }

    const missedCount = (schedules ?? []).filter((s) => s.status === "MISSED").length;
    const partialCount = (schedules ?? []).filter((s) => s.status === "PARTIALLY_PAID").length;

    // 4. Telegram & review alerts
    const { count: pendingTelegramEntries } = await admin
      .from("collection_batch_entries")
      .select("id", { count: "exact", head: true })
      .in("entry_status", ["NEEDS_REVIEW", "VALID"]);

    const { count: duplicateAlerts } = await admin
      .from("collection_batch_entries")
      .select("id", { count: "exact", head: true })
      .eq("entry_status", "DUPLICATE");

    const { count: processingErrors } = await admin
      .from("collection_batch_entries")
      .select("id", { count: "exact", head: true })
      .in("entry_status", ["INVALID", "FAILED"]);

    // 5. Daily trend aggregation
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
        activeLoans: activeLoansList.length,
        principalDisbursed,
        contractualRepaymentAmount,
        actualCollectionReceived,
        remainingContractualRepayment,
        todayExpectedCollection,
        todayActualCollection,
        missedCount,
        partialCount,
        pendingTelegramEntries: pendingTelegramEntries ?? 0,
        duplicateAlerts: duplicateAlerts ?? 0,
        processingErrors: processingErrors ?? 0,
        completedLoans,
        preclosedLoans,
      },
      dailyTrends,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

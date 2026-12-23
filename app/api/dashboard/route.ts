import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST, addDaysISO } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import { ensureFirstRunBackfill } from "@/lib/collections/backfill";
import { compareByLoanStartDateAsc } from "@/lib/calculations/sort";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const todayIST = getTodayIST();

    const fromDate = searchParams.get("from") || addDaysISO(todayIST, -6);
    const toDate = searchParams.get("to") || todayIST;
    const customerId = searchParams.get("customerId");
    const loanId = searchParams.get("loanId");

    // 0. Ensure schedules exist & first-run backfill / tenure closures are synced
    await admin.rpc("generate_daily_schedules", {
      p_loan_id: null,
      p_actor_id: null,
    });
    const backfillResult = await ensureFirstRunBackfill(admin, null);

    // 1. Customers count
    const { count: totalCustomers } = await admin
      .from("customers")
      .select("id", { count: "exact", head: true })
      .eq("status", "ACTIVE");

    // 2. Loans summary (paginated)
    const loans = await fetchAllRows(() => {
      let q = admin
        .from("loans")
        .select("*, customers(customer_code, full_name)")
        .order("start_date", { ascending: true })
        .order("created_at", { ascending: true });
      if (customerId) q = q.eq("customer_id", customerId);
      if (loanId) q = q.eq("id", loanId);
      return q;
    });

    loans.sort((a, b) => {
      const cA = Array.isArray(a.customers) ? a.customers[0] : a.customers;
      const cB = Array.isArray(b.customers) ? b.customers[0] : b.customers;
      return compareByLoanStartDateAsc(
        {
          start_date: a.start_date,
          created_at: a.created_at,
          loan_code: a.loan_code,
          customer_code: cA?.customer_code,
          full_name: cA?.full_name,
          id: a.id,
        },
        {
          start_date: b.start_date,
          created_at: b.created_at,
          loan_code: b.loan_code,
          customer_code: cB?.customer_code,
          full_name: cB?.full_name,
          id: b.id,
        }
      );
    });

    const allLoans = loans.filter((l) => l.status !== "CANCELLED");
    // Latest-loan-only rule: superseded previous closed loans are tracking-only and excluded from calculations
    const { activeCalculationLoans, supersededLoanIds } = filterLatestLoansForCalculation(allLoans);
    const openLoansList = activeCalculationLoans.filter((l) => l.status === "ACTIVE");
    const completedLoans = allLoans.filter((l) => l.status === "COMPLETED").length;
    const preclosedLoans = allLoans.filter((l) => l.status === "PRECLOSED").length;

    const principalDisbursed = activeCalculationLoans.reduce((acc, l) => acc + Number(l.principal_amount), 0);
    const dailyRecoveryTarget = openLoansList.reduce(
      (acc, l) => acc + Number(l.daily_installment),
      0
    );
    const contractualRepaymentAmount = activeCalculationLoans.reduce(
      (acc, l) => acc + Number(l.total_contractual_repayment),
      0
    );
    const actualCollectionReceived = activeCalculationLoans.reduce(
      (acc, l) => acc + Number(l.total_actual_received),
      0
    );
    const remainingContractualRepayment = openLoansList.reduce(
      (acc, l) => acc + Number(l.remaining_contractual_repayment),
      0
    );

    // 2b. Reconciliation mismatches (only latest active calculation loans, excluding history-only superseded loans)
    const mismatchLoans = [];
    for (const l of activeCalculationLoans) {
      if (supersededLoanIds.has(l.id)) continue;
      const recon = calculateLoanReconciliation(l, todayIST);
      if (recon.isMismatch && (recon.severity === "SHORT" || recon.severity === "AHEAD")) {
        const cObj = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        mismatchLoans.push({
          loan_id: l.id,
          loan_code: l.loan_code,
          customer_id: l.customer_id,
          customer_name: cObj?.full_name ?? "-",
          customer_code: cObj?.customer_code ?? "-",
          start_date: l.start_date,
          created_at: l.created_at,
          daily_installment: Number(l.daily_installment),
          days_completed: recon.daysCompleted,
          expected_by_days: recon.expectedByDaysRupees,
          total_actual_received: recon.actualReceivedRupees,
          difference: recon.differenceRupees,
          severity: recon.severity,
        });
      }
    }
    mismatchLoans.sort((a, b) =>
      compareByLoanStartDateAsc(
        {
          start_date: a.start_date,
          created_at: a.created_at,
          loan_code: a.loan_code,
          customer_code: a.customer_code,
          full_name: a.customer_name,
          id: a.loan_id,
        },
        {
          start_date: b.start_date,
          created_at: b.created_at,
          loan_code: b.loan_code,
          customer_code: b.customer_code,
          full_name: b.customer_name,
          id: b.loan_id,
        }
      )
    );

    // 2c. Completed / Preclosed loans in selected date range + specifically today
    const { data: closuresData } = await admin
      .from("loan_closures")
      .select("loan_id, closure_type, closure_date");
    const closureTypeMap = new Map(
      (closuresData ?? []).map((c) => [c.loan_id, c.closure_type as string])
    );

    const closedLoansInRange = allLoans
      .filter(
        (l) =>
          (l.status === "COMPLETED" || l.status === "PRECLOSED") &&
          l.closed_date &&
          l.closed_date >= fromDate &&
          l.closed_date <= toDate
      )
      .map((l) => {
        const cObj = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        const explicitType = closureTypeMap.get(l.id);
        const closureType =
          l.status === "PRECLOSED" || explicitType === "PRECLOSURE"
            ? ("PRECLOSURE" as const)
            : Number(l.remaining_contractual_repayment) === 0
            ? ("FULL_RECOVERY" as const)
            : ("TENURE_COMPLETED" as const);
        return {
          loan_id: l.id,
          loan_code: l.loan_code,
          customer_id: l.customer_id,
          customer_name: cObj?.full_name ?? "-",
          customer_code: cObj?.customer_code ?? "-",
          start_date: l.start_date as string,
          created_at: l.created_at as string,
          status: l.status,
          closure_type: closureType,
          closed_date: l.closed_date as string,
          principal_amount: Number(l.principal_amount),
          total_contractual_repayment: Number(l.total_contractual_repayment),
          total_actual_received: Number(l.total_actual_received),
          remaining_contractual_repayment: Number(l.remaining_contractual_repayment),
        };
      })
      .sort((a, b) =>
        compareByLoanStartDateAsc(
          {
            start_date: a.start_date,
            created_at: a.created_at,
            loan_code: a.loan_code,
            customer_code: a.customer_code,
            full_name: a.customer_name,
            id: a.loan_id,
          },
          {
            start_date: b.start_date,
            created_at: b.created_at,
            loan_code: b.loan_code,
            customer_code: b.customer_code,
            full_name: b.customer_name,
            id: b.loan_id,
          }
        )
      );

    const todayCompletedCount = closedLoansInRange.filter(
      (c) => c.closed_date === todayIST
    ).length;

    // 3. Schedules in range + today's snapshot (paginated!)
    const schedules = await fetchAllRows(() => {
      let schedQuery = admin
        .from("collection_schedules")
        .select(
          "id, scheduled_date, expected_amount, actual_received_amount, status, loan_id, customer_id, customers(customer_code, full_name), loans(loan_code, start_date, created_at)"
        )
        .gte("scheduled_date", fromDate)
        .lte("scheduled_date", toDate)
        .order("id", { ascending: true });
      if (customerId) schedQuery = schedQuery.eq("customer_id", customerId);
      if (loanId) schedQuery = schedQuery.eq("loan_id", loanId);
      return schedQuery;
    });

    const loanMetaById = new Map(
      loans.map((l) => [
        l.id,
        {
          status: l.status as string,
          closed_date: (l.closed_date as string | null) ?? null,
          term_number: Number(l.term_number ?? 1),
          loan_code: String(l.loan_code ?? ""),
          start_date: String(l.start_date ?? ""),
          created_at: String(l.created_at ?? ""),
        },
      ])
    );

    const isPostClosureRow = (loanIdVal: string, schedDate: string) => {
      const lm = loanMetaById.get(loanIdVal);
      if (!lm) return false;
      return (
        (lm.status === "PRECLOSED" || lm.status === "COMPLETED") &&
        Boolean(lm.closed_date) &&
        schedDate > (lm.closed_date as string)
      );
    };

    const pickPreferredSchedule = <T extends { loan_id: string }>(existing: T, candidate: T): T => {
      const lmA = loanMetaById.get(existing.loan_id);
      const lmB = loanMetaById.get(candidate.loan_id);
      const aActive = lmA?.status === "ACTIVE" ? 1 : 0;
      const bActive = lmB?.status === "ACTIVE" ? 1 : 0;
      if (aActive !== bActive) return bActive > aActive ? candidate : existing;
      const termA = lmA?.term_number ?? 0;
      const termB = lmB?.term_number ?? 0;
      if (termA !== termB) return termB > termA ? candidate : existing;
      return (lmB?.loan_code ?? "").localeCompare(lmA?.loan_code ?? "") > 0 ? candidate : existing;
    };

    const tRowsRaw = await fetchAllRows(() => {
      let tq = admin
        .from("collection_schedules")
        .select("id, loan_id, customer_id, expected_amount, actual_received_amount, status")
        .eq("scheduled_date", todayIST)
        .order("id", { ascending: true });
      if (customerId) tq = tq.eq("customer_id", customerId);
      if (loanId) tq = tq.eq("loan_id", loanId);
      return tq;
    });

    const tRowsByCustomer = new Map<string, (typeof tRowsRaw)[number]>();
    for (const row of tRowsRaw) {
      if (row.status === "CANCELLED") continue;
      if (isPostClosureRow(row.loan_id, todayIST)) continue;
      const key = String(row.customer_id);
      const prev = tRowsByCustomer.get(key);
      tRowsByCustomer.set(key, prev ? pickPreferredSchedule(prev, row) : row);
    }
    const tRows = Array.from(tRowsByCustomer.values());

    const todayExpectedCollection = tRows.reduce((acc, s) => acc + Number(s.expected_amount), 0);
    const todayActualCollection = tRows.reduce(
      (acc, s) => acc + Number(s.actual_received_amount),
      0
    );
    const notReceivedTodayCount = tRows.filter((s) => s.status === "MISSED").length;

    // 4. Not Received (MISSED) highlights across active loans
    const { data: missedRows } = await admin
      .from("collection_schedules")
      .select(
        "id, loan_id, customer_id, scheduled_date, expected_amount, loans!inner(loan_code, status, start_date, created_at), customers(customer_code, full_name)"
      )
      .eq("status", "MISSED")
      .eq("loans.status", "ACTIVE")
      .order("scheduled_date", { ascending: false })
      .limit(50);

    const notReceivedItems = (missedRows ?? [])
      .map((m) => {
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
          _start_date: lObj?.start_date as string | undefined,
          _created_at: lObj?.created_at as string | undefined,
        };
      })
      .sort((a, b) =>
        compareByLoanStartDateAsc(
          {
            start_date: a._start_date,
            created_at: a._created_at,
            loan_code: a.loan_code,
            customer_code: a.customer_code,
            full_name: a.customer_name,
            id: a.schedule_id,
          },
          {
            start_date: b._start_date,
            created_at: b._created_at,
            loan_code: b.loan_code,
            customer_code: b.customer_code,
            full_name: b.customer_name,
            id: b.schedule_id,
          }
        )
      )
      .map(({ _start_date: _s, _created_at: _c, ...item }) => item);

    const partialCount = schedules.filter((s) => s.status === "PARTIALLY_PAID").length;

    // 5. Unapproved days check (last 90 days up to todayIST, paginated!)
    const lookbackStart = addDaysISO(todayIST, -90);
    const [activeScheds, approvalsRes] = await Promise.all([
      fetchAllRows<{
        scheduled_date: string;
        expected_amount: number;
        actual_received_amount: number;
        status: string;
      }>(() =>
        admin
          .from("collection_schedules")
          .select(
            "id, scheduled_date, expected_amount, actual_received_amount, status, loans!inner(status)"
          )
          .gte("scheduled_date", lookbackStart)
          .lte("scheduled_date", todayIST)
          .eq("loans.status", "ACTIVE")
          .neq("status", "CANCELLED")
          .order("id", { ascending: true })
      ),
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status")
        .gte("collection_date", lookbackStart)
        .lte("collection_date", todayIST),
    ]);

    const approvedDates = new Set(
      (approvalsRes.data ?? [])
        .filter((a) => a.status === "APPROVED")
        .map((a) => a.collection_date)
    );

    const unapprovedMap = new Map<
      string,
      {
        date: string;
        activeCount: number;
        expectedTotal: number;
        collectedTotal: number;
        status: "PENDING";
      }
    >();
    for (const s of activeScheds) {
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

    // 6. Daily trend aggregation (latest date at top + pending customer names for hover tooltip)
    const trendMap = new Map<
      string,
      {
        date: string;
        expected: number;
        actual: number;
        pending: number;
        pendingCustomers: Array<{
          customer_id: string;
          customer_name: string;
          loan_code: string;
          expected: number;
          actual: number;
          pending: number;
        }>;
      }
    >();
    const trendSchedulesByCustDate = new Map<string, (typeof schedules)[number]>();
    for (const s of schedules) {
      if (s.status === "CANCELLED") continue;
      if (supersededLoanIds.has(s.loan_id)) continue;
      if (isPostClosureRow(s.loan_id, s.scheduled_date)) continue;
      const key = `${s.customer_id}:${s.scheduled_date}`;
      const prev = trendSchedulesByCustDate.get(key);
      trendSchedulesByCustDate.set(key, prev ? pickPreferredSchedule(prev, s) : s);
    }

    for (const s of trendSchedulesByCustDate.values()) {
      let entry = trendMap.get(s.scheduled_date);
      if (!entry) {
        entry = {
          date: s.scheduled_date,
          expected: 0,
          actual: 0,
          pending: 0,
          pendingCustomers: [],
        };
        trendMap.set(s.scheduled_date, entry);
      }
      const exp = Number(s.expected_amount);
      const act = Number(s.actual_received_amount);
      const pend = Math.max(0, exp - act);
      entry.expected += exp;
      entry.actual += act;
      entry.pending += pend;
      if (pend > 0) {
        const cObj = (Array.isArray(s.customers) ? s.customers[0] : s.customers) as { full_name?: string } | null;
        const lObj = (Array.isArray(s.loans) ? s.loans[0] : s.loans) as { loan_code?: string } | null;
        entry.pendingCustomers.push({
          customer_id: String(s.customer_id),
          customer_name: cObj?.full_name ?? "-",
          loan_code: lObj?.loan_code ?? "-",
          expected: exp,
          actual: act,
          pending: pend,
        });
      }
    }
    const loanMetaByCode = new Map(
      loans.map((l) => [
        String(l.loan_code ?? ""),
        { start_date: String(l.start_date ?? ""), created_at: String(l.created_at ?? "") },
      ])
    );
    const dailyTrends = Array.from(trendMap.values())
      .map((entry) => ({
        ...entry,
        pendingCustomers: [...entry.pendingCustomers].sort((a, b) => {
          const lmA = loanMetaByCode.get(a.loan_code);
          const lmB = loanMetaByCode.get(b.loan_code);
          return compareByLoanStartDateAsc(
            {
              start_date: lmA?.start_date,
              created_at: lmA?.created_at,
              loan_code: a.loan_code,
              full_name: a.customer_name,
              id: a.customer_id,
            },
            {
              start_date: lmB?.start_date,
              created_at: lmB?.created_at,
              loan_code: b.loan_code,
              full_name: b.customer_name,
              id: b.customer_id,
            }
          );
        }),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    const closedLoansInRangeClean = closedLoansInRange.map(
      ({ start_date: _sd, created_at: _ca, ...item }) => item
    );
    const mismatchLoansClean = mismatchLoans.map(({ created_at: _ca, ...item }) => item);

    return NextResponse.json({
      todayIST,
      backfillResult,
      kpis: {
        totalCustomers: totalCustomers ?? 0,
        totalLoansCount: activeCalculationLoans.length,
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
        mismatchCount: mismatchLoansClean.length,
        todayCompletedCount,
      },
      notReceivedItems,
      unapprovedDays,
      dailyTrends,
      completedLoansList: closedLoansInRangeClean,
      mismatchLoans: mismatchLoansClean,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

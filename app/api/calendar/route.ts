import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { syncTenureCompletions } from "@/lib/collections/backfill";
import {
  compareByLoanStartDateAsc,
  extractJoinedCustomer,
  extractJoinedLoan,
} from "@/lib/calculations/sort";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const today = getTodayIST();
    const year = searchParams.get("year") || today.slice(0, 4);
    const month = searchParams.get("month") || today.slice(5, 7);
    const from = searchParams.get("from") || `${year}-${month}-01`;
    const lastDay = new Date(Number(year), Number(month), 0).getDate();
    const to = searchParams.get("to") || `${year}-${month}-${String(lastDay).padStart(2, "0")}`;
    const customerId = searchParams.get("customerId");
    const loanId = searchParams.get("loanId");

    await syncTenureCompletions(admin, today, null);

    // Fetch schedules strictly by scheduled_date (= Daily Collection Start Date onward, NOT loan given date)
    const rawSchedules = await fetchAllRows(() => {
      let schedQuery = admin
        .from("collection_schedules")
        .select(
          "id, loan_id, customer_id, day_number, scheduled_date, expected_amount, actual_received_amount, status, loans(loan_code, term_number, status, start_date, closed_date, created_at), customers(customer_code, full_name)"
        )
        .gte("scheduled_date", from)
        .lte("scheduled_date", to)
        .neq("status", "CANCELLED")
        .order("scheduled_date", { ascending: true })
        .order("id", { ascending: true });

      if (customerId) schedQuery = schedQuery.eq("customer_id", customerId);
      if (loanId) schedQuery = schedQuery.eq("loan_id", loanId);
      return schedQuery;
    });

    // Exclude overlapping post-closure schedules of closed loans (e.g. old Term #1 rows on 21st after closed on 20th)
    // and ensure at most 1 row per customer per date (preferring latest/ACTIVE loan term when overlapping!)
    const nonPostClosure = rawSchedules.filter((s) => {
      const lObj = (Array.isArray(s.loans) ? s.loans[0] : s.loans) as {
        status?: string;
        closed_date?: string | null;
      } | null;
      if (
        lObj &&
        (lObj.status === "PRECLOSED" || lObj.status === "COMPLETED") &&
        lObj.closed_date &&
        s.scheduled_date > lObj.closed_date
      ) {
        return false;
      }
      return true;
    });

    const dedupByCustomerDate = new Map<string, (typeof nonPostClosure)[number]>();
    for (const s of nonPostClosure) {
      const key = `${s.customer_id}:${s.scheduled_date}`;
      const prev = dedupByCustomerDate.get(key);
      if (!prev) {
        dedupByCustomerDate.set(key, s);
        continue;
      }
      const prevLoan = (Array.isArray(prev.loans) ? prev.loans[0] : prev.loans) as {
        status?: string;
        term_number?: number;
      } | null;
      const curLoan = (Array.isArray(s.loans) ? s.loans[0] : s.loans) as {
        status?: string;
        term_number?: number;
      } | null;
      const curTerm = Number(curLoan?.term_number ?? 1);
      const prevTerm = Number(prevLoan?.term_number ?? 1);
      if (
        (curLoan?.status === "ACTIVE" && prevLoan?.status !== "ACTIVE") ||
        (curTerm > prevTerm && !(prevLoan?.status === "ACTIVE" && curLoan?.status !== "ACTIVE"))
      ) {
        dedupByCustomerDate.set(key, s);
      }
    }
    const schedules = Array.from(dedupByCustomerDate.values()).sort((a, b) => {
      const loanA = extractJoinedLoan(a.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
      const loanB = extractJoinedLoan(b.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
      const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
      const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
      return compareByLoanStartDateAsc(
        {
          start_date: loanA?.start_date,
          created_at: loanA?.created_at,
          loan_code: loanA?.loan_code,
          customer_code: custA?.customer_code,
          full_name: custA?.full_name,
          id: a.id,
        },
        {
          start_date: loanB?.start_date,
          created_at: loanB?.created_at,
          loan_code: loanB?.loan_code,
          customer_code: custB?.customer_code,
          full_name: custB?.full_name,
          id: b.id,
        }
      );
    });

    let closureQuery = admin
      .from("loan_closures")
      .select(
        "id, loan_id, customer_id, closure_type, closure_date, settlement_amount_received, adjustment_amount, loans(loan_code, term_number, start_date, created_at, principal_amount, total_actual_received, remaining_contractual_repayment), customers(customer_code, full_name)"
      )
      .gte("closure_date", from)
      .lte("closure_date", to);
    if (customerId) closureQuery = closureQuery.eq("customer_id", customerId);
    if (loanId) closureQuery = closureQuery.eq("loan_id", loanId);

    let closedLoansQuery = admin
      .from("loans")
      .select(
        "id, loan_code, term_number, start_date, created_at, customer_id, status, closed_date, principal_amount, total_contractual_repayment, total_actual_received, remaining_contractual_repayment, customers(customer_code, full_name)"
      )
      .in("status", ["COMPLETED", "PRECLOSED"])
      .gte("closed_date", from)
      .lte("closed_date", to);
    if (customerId) closedLoansQuery = closedLoansQuery.eq("customer_id", customerId);
    if (loanId) closedLoansQuery = closedLoansQuery.eq("id", loanId);

    const [{ data: explicitClosures }, { data: closedLoans }, { data: approvals }] = await Promise.all([
      closureQuery,
      closedLoansQuery,
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status, received_count, not_received_count, total_collected")
        .gte("collection_date", from)
        .lte("collection_date", to),
    ]);

    const closureByLoanId = new Map<string, Record<string, unknown>>();
    for (const c of explicitClosures ?? []) {
      closureByLoanId.set(c.loan_id, { ...c });
    }
    for (const l of closedLoans ?? []) {
      if (!closureByLoanId.has(l.id) && l.closed_date) {
        closureByLoanId.set(l.id, {
          id: `auto-${l.id}`,
          loan_id: l.id,
          customer_id: l.customer_id,
          closure_type:
            l.status === "PRECLOSED"
              ? "PRECLOSURE"
              : Number(l.remaining_contractual_repayment) === 0
              ? "FULL_COMPLETION"
              : "TENURE_COMPLETED",
          closure_date: l.closed_date,
          settlement_amount_received: 0,
          adjustment_amount: 0,
          loans: {
            loan_code: l.loan_code,
            term_number: l.term_number ?? 1,
            start_date: l.start_date,
            created_at: l.created_at,
            principal_amount: l.principal_amount,
            total_actual_received: l.total_actual_received,
            remaining_contractual_repayment: l.remaining_contractual_repayment,
          },
          customers: l.customers,
        });
      }
    }

    // Include any reconciled CLOSURE payment_transactions (e.g. moved from reversed post-closure rows)
    const closedLoanIds = Array.from(closureByLoanId.keys());
    if (closedLoanIds.length > 0) {
      const { data: closureTxns } = await admin
        .from("payment_transactions")
        .select("loan_id, amount")
        .in("loan_id", closedLoanIds)
        .eq("status", "COMMITTED")
        .eq("payment_channel", "CLOSURE");

      const txnSumByLoan = new Map<string, number>();
      for (const tx of closureTxns ?? []) {
        txnSumByLoan.set(tx.loan_id, (txnSumByLoan.get(tx.loan_id) ?? 0) + Number(tx.amount ?? 0));
      }
      for (const [lid, entry] of closureByLoanId.entries()) {
        const txnSum = txnSumByLoan.get(lid);
        if (txnSum !== undefined && txnSum > Number(entry.settlement_amount_received ?? 0)) {
          entry.settlement_amount_received = txnSum;
        }
      }
    }

    const sortedClosures = Array.from(closureByLoanId.values()).sort((a, b) => {
      const loanA = extractJoinedLoan(a.loans as { start_date?: string; created_at?: string; loan_code?: string } | null);
      const loanB = extractJoinedLoan(b.loans as { start_date?: string; created_at?: string; loan_code?: string } | null);
      const custA = extractJoinedCustomer(a.customers as { customer_code?: string; full_name?: string } | null);
      const custB = extractJoinedCustomer(b.customers as { customer_code?: string; full_name?: string } | null);
      return compareByLoanStartDateAsc(
        {
          start_date: loanA?.start_date,
          created_at: loanA?.created_at,
          loan_code: loanA?.loan_code,
          customer_code: custA?.customer_code,
          full_name: custA?.full_name,
          id: String(a.loan_id ?? ""),
        },
        {
          start_date: loanB?.start_date,
          created_at: loanB?.created_at,
          loan_code: loanB?.loan_code,
          customer_code: custB?.customer_code,
          full_name: custB?.full_name,
          id: String(b.loan_id ?? ""),
        }
      );
    });

    return NextResponse.json({
      from,
      to,
      schedules,
      closures: sortedClosures,
      approvals: approvals ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

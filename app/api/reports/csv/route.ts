import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateCsvContent } from "@/lib/reports/csv-generator";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import {
  compareByLoanStartDateAsc,
  extractJoinedCustomer,
  extractJoinedLoan,
} from "@/lib/calculations/sort";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "daily_collections";
    const scope = (searchParams.get("scope") || (searchParams.get("loanId") ? "user" : "all")) as
      | "all"
      | "user";
    const loanId = searchParams.get("loanId");
    const customerId = searchParams.get("customerId");
    const todayIST = getTodayIST();
    const from = searchParams.get("from") || `${todayIST.slice(0, 7)}-01`;
    const to = searchParams.get("to") || todayIST;

    const admin = createAdminClient();
    let csv = "";

    if (type === "all_users_ledger" || (type === "customer_ledger" && scope === "all")) {
      const schedulesRaw = await fetchAllRows(() => {
        let q = admin
          .from("collection_schedules")
          .select(
            "id, loan_id, customer_id, day_number, scheduled_date, expected_amount, actual_received_amount, running_contractual_balance, status, notes, loans(loan_code, principal_amount, status, closed_date, term_number, start_date, created_at), customers(customer_code, full_name)"
          )
          .gte("scheduled_date", from)
          .lte("scheduled_date", to)
          .neq("status", "CANCELLED")
          .order("scheduled_date", { ascending: true })
          .order("id", { ascending: true });
        if (scope === "user" && loanId) q = q.eq("loan_id", loanId);
        else if (scope === "user" && customerId) q = q.eq("customer_id", customerId);
        return q;
      });

      // Exclude post-closure schedules of closed loans & deduplicate customer:date overlaps
      const schedDedup = new Map<string, (typeof schedulesRaw)[number]>();
      for (const s of schedulesRaw) {
        const lObj = (Array.isArray(s.loans) ? s.loans[0] : s.loans) as {
          status?: string;
          closed_date?: string | null;
          term_number?: number;
        } | null;
        if (
          lObj &&
          (lObj.status === "PRECLOSED" || lObj.status === "COMPLETED") &&
          lObj.closed_date &&
          s.scheduled_date > lObj.closed_date
        ) {
          continue;
        }
        const key = `${s.customer_id}:${s.scheduled_date}`;
        const prev = schedDedup.get(key);
        if (!prev) {
          schedDedup.set(key, s);
          continue;
        }
        const prevLoan = (Array.isArray(prev.loans) ? prev.loans[0] : prev.loans) as {
          status?: string;
          term_number?: number;
        } | null;
        if (
          (lObj?.status === "ACTIVE" && prevLoan?.status !== "ACTIVE") ||
          Number(lObj?.term_number ?? 1) > Number(prevLoan?.term_number ?? 1)
        ) {
          schedDedup.set(key, s);
        }
      }
      const schedules = Array.from(schedDedup.values()).sort((a, b) => {
        const loanA = extractJoinedLoan(a.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const loanB = extractJoinedLoan(b.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
        const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
        return (
          compareByLoanStartDateAsc(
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
          ) ||
          String(a.scheduled_date ?? "").localeCompare(String(b.scheduled_date ?? "")) ||
          Number(a.day_number ?? 0) - Number(b.day_number ?? 0)
        );
      });

      csv = generateCsvContent(
        [
          "Customer Code",
          "Customer Name",
          "Loan Code",
          "Date",
          "Day",
          "Expected Daily",
          "Actual Received",
          "Remaining Balance",
          "Status",
          "Notes",
        ],
        schedules.map((s) => {
          const cust = Array.isArray(s.customers) ? s.customers[0] : s.customers;
          const loan = Array.isArray(s.loans) ? s.loans[0] : s.loans;
          return [
            cust?.customer_code ?? "",
            cust?.full_name ?? "",
            loan?.loan_code ?? "",
            s.scheduled_date,
            s.day_number,
            s.expected_amount,
            s.actual_received_amount,
            s.running_contractual_balance,
            s.status,
            s.notes ?? "",
          ];
        })
      );
    } else if (type === "customer_ledger") {
      let targetLoanId = loanId;
      if (!targetLoanId && customerId) {
        const { data: latestLoan } = await admin
          .from("loans")
          .select("id")
          .eq("customer_id", customerId)
          .order("term_number", { ascending: false })
          .limit(1)
          .maybeSingle();
        targetLoanId = latestLoan?.id ?? null;
      }
      if (!targetLoanId) throw new Error("LOAN_NOT_FOUND: Select a loan or customer");

      const { data: loan } = await admin
        .from("loans")
        .select("*, customers(customer_code, full_name)")
        .eq("id", targetLoanId)
        .single();

      const schedules = await fetchAllRows(() => {
        let schedQuery = admin
          .from("collection_schedules")
          .select("*")
          .eq("loan_id", targetLoanId!)
          .neq("status", "CANCELLED")
          .order("day_number", { ascending: true });
        if (searchParams.get("from")) schedQuery = schedQuery.gte("scheduled_date", from);
        if (searchParams.get("to")) schedQuery = schedQuery.lte("scheduled_date", to);
        return schedQuery;
      });

      const cust = Array.isArray(loan?.customers) ? loan.customers[0] : loan?.customers;
      let cum = 0;
      const rows = schedules.map((s, idx) => {
        cum += Number(s.actual_received_amount);
        return [
          idx + 1,
          cust?.full_name ?? "-",
          s.scheduled_date,
          idx === 0 ? loan?.principal_amount : "",
          s.expected_amount,
          s.actual_received_amount,
          s.day_number,
          cum,
          s.running_contractual_balance,
          s.status,
          s.notes ?? "",
        ];
      });
      csv = generateCsvContent(
        [
          "Serial No",
          "Customer Name",
          "Date",
          "Principal Disbursed",
          "Expected Daily",
          "Actual Received",
          "Day",
          "Cumulative Received",
          "Remaining Balance",
          "Status",
          "Remarks",
        ],
        rows
      );
    } else if (type === "daily_collections" || type === "monthly_collections") {
      const txns = await fetchAllRows(() => {
        let q = admin
          .from("payment_transactions")
          .select(
            "id, txn_code, payment_date, amount, payment_mode, payment_channel, status, customers(customer_code, full_name), loans(loan_code, start_date, created_at)"
          )
          .gte("payment_date", from)
          .lte("payment_date", to)
          .eq("status", "COMMITTED")
          .order("payment_date", { ascending: true })
          .order("id", { ascending: true });

        if (scope === "user" && loanId) q = q.eq("loan_id", loanId);
        else if (scope === "user" && customerId) q = q.eq("customer_id", customerId);
        return q;
      });

      txns.sort((a, b) => {
        const loanA = extractJoinedLoan(a.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const loanB = extractJoinedLoan(b.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
        const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
        return (
          compareByLoanStartDateAsc(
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
          ) || String(a.payment_date ?? "").localeCompare(String(b.payment_date ?? ""))
        );
      });

      csv = generateCsvContent(
        [
          "Txn Code",
          "Payment Date",
          "Customer Code",
          "Customer Name",
          "Loan Code",
          "Amount",
          "Mode",
          "Channel",
          "Status",
        ],
        txns.map((t) => {
          const cust = Array.isArray(t.customers) ? t.customers[0] : t.customers;
          const loan = Array.isArray(t.loans) ? t.loans[0] : t.loans;
          return [
            t.txn_code,
            t.payment_date,
            cust?.customer_code ?? "",
            cust?.full_name ?? "",
            loan?.loan_code ?? "",
            t.amount,
            t.payment_mode,
            t.payment_channel,
            t.status,
          ];
        })
      );
    } else {
      const allLoans = await fetchAllRows(() => {
        let q = admin
          .from("loans")
          .select(
            "id, customer_id, loan_code, term_number, start_date, expected_end_date, closed_date, created_at, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, status, customers(customer_code, full_name)"
          )
          .neq("status", "CANCELLED")
          .lte("start_date", to)
          .order("start_date", { ascending: true })
          .order("created_at", { ascending: true });

        if (scope === "user" && loanId) q = q.eq("id", loanId);
        else if (scope === "user" && customerId) q = q.eq("customer_id", customerId);
        return q;
      });

      // Latest-loan-only portfolio rule when scope === "all" so CSV matches PDF & Dashboard 1:1
      const { activeCalculationLoans } = filterLatestLoansForCalculation(allLoans);
      const baseLoans = scope === "all" ? activeCalculationLoans : allLoans;

      const loans = (
        type === "outstanding_repayment"
          ? baseLoans.filter((l) => Number(l.remaining_contractual_repayment) > 0)
          : [...baseLoans]
      ).sort((a, b) => {
        const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
        const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
        return compareByLoanStartDateAsc(
          {
            start_date: a.start_date,
            created_at: a.created_at,
            loan_code: a.loan_code,
            customer_code: custA?.customer_code,
            full_name: custA?.full_name,
            id: a.id,
          },
          {
            start_date: b.start_date,
            created_at: b.created_at,
            loan_code: b.loan_code,
            customer_code: custB?.customer_code,
            full_name: custB?.full_name,
            id: b.id,
          }
        );
      });

      csv = generateCsvContent(
        [
          "Loan Code",
          "Term",
          "Customer Code",
          "Customer Name",
          "Start Date",
          "Completion Date",
          "Closed Date",
          "Principal Disbursed",
          "Daily Installment",
          "Duration Days",
          "Days Completed",
          "Expected Till Today",
          "Total Receivable",
          "Received Till Date",
          "Total Pending",
          "Reconciliation",
          "Status",
        ],
        loans.map((l) => {
          const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
          const recon = calculateLoanReconciliation(l, todayIST);
          return [
            l.loan_code,
            l.term_number ?? 1,
            cust?.customer_code ?? "",
            cust?.full_name ?? "",
            l.start_date,
            l.expected_end_date,
            l.closed_date ?? "",
            l.principal_amount,
            l.daily_installment,
            l.duration_days,
            recon.daysCompleted,
            recon.expectedByDaysRupees,
            l.total_contractual_repayment,
            l.total_actual_received,
            l.remaining_contractual_repayment,
            recon.isMismatch ? `MISMATCH (${recon.differenceRupees})` : "MATCHED",
            l.status,
          ];
        })
      );
    }

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${type}-${from}-to-${to}.csv"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

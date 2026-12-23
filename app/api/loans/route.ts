import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import { getTodayIST } from "@/lib/calculations/date";
import { marathiSearchIncludes } from "@/lib/names/marathi-match";
import { syncTenureCompletions } from "@/lib/collections/backfill";
import { createLoanWithScheduleSafe } from "@/lib/loans/create-loan";
import { compareByLoanStartDateAsc, extractJoinedCustomer } from "@/lib/calculations/sort";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") ?? "ALL";
    const customerId = searchParams.get("customerId");
    const q = searchParams.get("q")?.trim() ?? "";
    const todayIST = getTodayIST();

    // Ensure tenure-finished loans are synced
    await syncTenureCompletions(admin, todayIST, null);

    let loans = await fetchAllRows(() => {
      let query = admin
        .from("loans")
        .select("*, customers(id, customer_code, full_name, mobile_number, address)")
        .order("start_date", { ascending: true })
        .order("created_at", { ascending: true });

      if (status !== "ALL") query = query.eq("status", status);
      if (customerId) query = query.eq("customer_id", customerId);
      return query;
    });

    if (q) {
      const lower = q.toLowerCase();
      loans = loans.filter((l) => {
        const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        return (
          l.loan_code.toLowerCase().includes(lower) ||
          (l.plan_name_snapshot ?? "").toLowerCase().includes(lower) ||
          (l.status ?? "").toLowerCase().includes(lower) ||
          String(l.principal_amount).includes(q) ||
          String(l.daily_installment).includes(q) ||
          String(l.duration_days).includes(q) ||
          (cust?.full_name ? marathiSearchIncludes(cust.full_name, q) : false) ||
          (cust?.customer_code ?? "").toLowerCase().includes(lower) ||
          (cust?.mobile_number ?? "").toLowerCase().includes(lower) ||
          (cust?.address ?? "").toLowerCase().includes(lower)
        );
      });
    }

    loans.sort((a, b) => {
      const custA = extractJoinedCustomer(a.customers);
      const custB = extractJoinedCustomer(b.customers);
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

    const { supersededLoanIds } = filterLatestLoansForCalculation(loans);
    const enrichedLoans = loans.map((l) => ({
      ...l,
      is_superseded: supersededLoanIds.has(l.id),
      reconciliation: supersededLoanIds.has(l.id) ? null : calculateLoanReconciliation(l, todayIST),
    }));

    return NextResponse.json({
      loans: enrichedLoans,
      supersededLoanIds: Array.from(supersededLoanIds),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createLoanSchema.parse(body);

    const admin = createAdminClient();
    const finalLoan = await createLoanWithScheduleSafe(admin, {
      customerId: parsed.customer_id,
      planId: parsed.plan_id ?? null,
      planName: parsed.plan_name ?? null,
      principalAmount: parsed.principal_amount ?? null,
      dailyInstallment: parsed.daily_installment ?? null,
      durationDays: parsed.duration_days ?? null,
      totalRepayment: parsed.total_repayment ?? null,
      startDate: parsed.start_date,
      historicalReceived: parsed.historical_received ?? 0,
      markPaidFromStart: parsed.mark_paid_from_start !== false,
      notes: parsed.notes ?? null,
      actorId: actor.userId,
    });

    return NextResponse.json({ loan: finalLoan }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

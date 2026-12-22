import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import { getTodayIST } from "@/lib/calculations/date";
import { markNewLoanPaidFromStart, syncTenureCompletions } from "@/lib/collections/backfill";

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
        .order("term_number", { ascending: false })
        .order("created_at", { ascending: false });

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
          (cust?.full_name ?? "").toLowerCase().includes(lower) ||
          (cust?.customer_code ?? "").toLowerCase().includes(lower) ||
          (cust?.mobile_number ?? "").toLowerCase().includes(lower) ||
          (cust?.address ?? "").toLowerCase().includes(lower)
        );
      });
    }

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
    const { data, error } = await admin.rpc("create_loan_with_schedule", {
      p_customer_id: parsed.customer_id,
      p_plan_id: parsed.plan_id ?? null,
      p_start_date: parsed.start_date,
      p_notes: parsed.notes ?? null,
      p_actor_id: actor.userId,
      p_principal_amount: parsed.principal_amount ?? null,
      p_daily_installment: parsed.daily_installment ?? null,
      p_duration_days: parsed.duration_days ?? null,
      p_total_repayment: parsed.total_repayment ?? null,
      p_plan_name: parsed.plan_name ?? null,
      p_historical_received: parsed.historical_received ?? 0,
    });

    if (error) {
      throw new Error(error.message);
    }

    let finalLoan = data;
    if (
      data?.id &&
      parsed.mark_paid_from_start !== false &&
      (parsed.historical_received ?? 0) === 0
    ) {
      await markNewLoanPaidFromStart(admin, data.id, actor.userId);
      const { data: refreshed } = await admin
        .from("loans")
        .select("*")
        .eq("id", data.id)
        .maybeSingle();
      if (refreshed) finalLoan = refreshed;
    }

    return NextResponse.json({ loan: finalLoan }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

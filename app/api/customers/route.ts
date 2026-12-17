import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createCustomerSchema } from "@/lib/validation/schemas";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { markNewLoanPaidFromStart, syncTenureCompletions } from "@/lib/collections/backfill";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() ?? "";
    const status = searchParams.get("status") ?? "ALL";

    await syncTenureCompletions(admin, getTodayIST(), null);

    const data = await fetchAllRows(() => {
      let query = admin
        .from("customers")
        .select(
          "*, loans(id, loan_code, term_number, plan_id, plan_name_snapshot, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, start_date, expected_end_date, closed_date, status)"
        )
        .order("created_at", { ascending: false });

      if (status !== "ALL") {
        query = query.eq("status", status);
      }
      return query;
    });

    let customers = data.map((c) => ({
      ...c,
      loans: [...(c.loans ?? [])].sort((a, b) => (b.term_number ?? 1) - (a.term_number ?? 1)),
    }));

    if (q) {
      const lower = q.toLowerCase();
      customers = customers.filter((c) => {
        const matchCustomer =
          c.full_name.toLowerCase().includes(lower) ||
          c.customer_code.toLowerCase().includes(lower) ||
          (c.mobile_number ?? "").toLowerCase().includes(lower) ||
          (c.address ?? "").toLowerCase().includes(lower);
        const matchLoan = (c.loans ?? []).some(
          (l: { loan_code?: string; plan_name_snapshot?: string; status?: string }) =>
            (l.loan_code ?? "").toLowerCase().includes(lower) ||
            (l.plan_name_snapshot ?? "").toLowerCase().includes(lower) ||
            (l.status ?? "").toLowerCase().includes(lower)
        );
        return matchCustomer || matchLoan;
      });
    }

    return NextResponse.json({ customers });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createCustomerSchema.parse(body);

    const admin = createAdminClient();
    const normalizedName = parsed.full_name.trim();

    const { data: existingList } = await admin
      .from("customers")
      .select("*, loans(id, loan_code, status)")
      .ilike("full_name", normalizedName);

    const exactMatch = (existingList ?? []).find(
      (c) => c.full_name.trim().toLowerCase() === normalizedName.toLowerCase()
    );

    let customer = exactMatch;

    if (exactMatch) {
      const hasActive = (exactMatch.loans ?? []).some((l: { status: string }) => l.status === "ACTIVE");
      if (hasActive) {
        throw new Error(
          `ACTIVE_LOAN_EXISTS: Customer "${exactMatch.full_name}" already exists with an open active loan. Close the existing loan before adding a new one.`
        );
      }
      if (!parsed.allow_existing_closed_customer) {
        throw new Error(
          `DUPLICATE_CUSTOMER_NAME: Customer "${exactMatch.full_name}" already exists. Duplicate customer names are not allowed.`
        );
      }
    } else {
      const { data: inserted, error } = await admin
        .from("customers")
        .insert({
          full_name: normalizedName,
          mobile_number: parsed.mobile_number ?? "",
          address: parsed.address ?? "",
          registration_date: parsed.start_date ?? parsed.registration_date ?? getTodayIST(),
          reference_id: parsed.reference_id ?? null,
          notes: parsed.notes ?? null,
          created_by: actor.userId,
          updated_by: actor.userId,
        })
        .select("*")
        .single();

      if (error || !inserted) {
        if (error?.message?.toLowerCase().includes("idx_customers_unique_name")) {
          throw new Error(
            `DUPLICATE_CUSTOMER_NAME: Customer "${normalizedName}" already exists.`
          );
        }
        throw new Error(`DATABASE_ERROR: ${error?.message}`);
      }
      customer = inserted;

      await admin.from("audit_logs").insert({
        entity_type: "CUSTOMER",
        entity_id: customer.id,
        action: "CUSTOMER_CREATED",
        new_value: customer,
        reason: "New customer registered",
        customer_id: customer.id,
        actor_profile_id: actor.userId,
        actor_role: actor.profile.role,
      });
    }

    let createdLoan = null;
    if (
      parsed.create_loan ||
      parsed.plan_id ||
      (parsed.principal_amount && parsed.daily_installment && parsed.duration_days)
    ) {
      const { data: loanData, error: loanErr } = await admin.rpc("create_loan_with_schedule", {
        p_customer_id: customer.id,
        p_plan_id: parsed.plan_id ?? null,
        p_start_date: parsed.start_date ?? parsed.registration_date ?? getTodayIST(),
        p_notes: parsed.notes ?? null,
        p_actor_id: actor.userId,
        p_principal_amount: parsed.principal_amount ?? null,
        p_daily_installment: parsed.daily_installment ?? null,
        p_duration_days: parsed.duration_days ?? null,
        p_total_repayment: parsed.total_repayment ?? null,
        p_plan_name: parsed.plan_name ?? null,
        p_historical_received: parsed.historical_received ?? 0,
      });

      if (loanErr) {
        throw new Error(loanErr.message);
      }
      createdLoan = loanData;

      if (
        createdLoan?.id &&
        parsed.mark_paid_from_start !== false &&
        (parsed.historical_received ?? 0) === 0
      ) {
        await markNewLoanPaidFromStart(admin, createdLoan.id, actor.userId);
        const { data: refreshed } = await admin
          .from("loans")
          .select("*")
          .eq("id", createdLoan.id)
          .maybeSingle();
        if (refreshed) createdLoan = refreshed;
      }
    }

    return NextResponse.json({ customer, loan: createdLoan }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

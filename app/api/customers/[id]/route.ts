import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateCustomerSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import {
  calculatePortfolioTotals,
  filterLatestLoansForCalculation,
} from "@/lib/calculations/user-edit-preview";
import { findMarathiCustomerMatches } from "@/lib/names/marathi-match";
import { compareByLoanStartDateAsc } from "@/lib/calculations/sort";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuthenticatedActor();
    const { id } = await context.params;
    const admin = createAdminClient();

    const { data: customer, error } = await admin
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    if (!customer) throw new Error("CUSTOMER_NOT_FOUND: Customer not found");

    const [loansRes, closuresRes, renewalsRes, paymentsCountRes, allLoans] = await Promise.all([
      admin
        .from("loans")
        .select("*")
        .eq("customer_id", id)
        .order("term_number", { ascending: false })
        .order("created_at", { ascending: false }),
      admin
        .from("loan_closures")
        .select("*")
        .eq("customer_id", id)
        .order("created_at", { ascending: false }),
      admin
        .from("loan_renewals")
        .select("*")
        .eq("customer_id", id)
        .order("created_at", { ascending: false }),
      admin
        .from("payment_transactions")
        .select("id", { count: "exact", head: true })
        .eq("customer_id", id),
      fetchAllRows<{
        id: string;
        customer_id: string;
        term_number: number;
        status: string;
        principal_amount: number;
        daily_installment: number;
        duration_days: number;
        total_contractual_repayment: number;
        total_actual_received: number;
        total_approved_adjustments: number;
        remaining_contractual_repayment: number;
        start_date: string;
        expected_end_date: string;
        closed_date: string | null;
        created_at: string;
      }>(() =>
        admin
          .from("loans")
          .select(
            "id, customer_id, term_number, status, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, start_date, expected_end_date, closed_date, created_at"
          )
          .order("id", { ascending: true })
      ),
    ]);

    const loans = [...(loansRes.data ?? [])].sort((a, b) =>
      compareByLoanStartDateAsc(
        {
          start_date: a.start_date,
          created_at: a.created_at,
          loan_code: a.loan_code,
          id: a.id,
        },
        {
          start_date: b.start_date,
          created_at: b.created_at,
          loan_code: b.loan_code,
          id: b.id,
        }
      )
    );
    const { supersededLoanIds } = filterLatestLoansForCalculation(allLoans);
    const portfolioTotals = calculatePortfolioTotals(allLoans);
    const canDelete = loans.length === 0 && (paymentsCountRes.count ?? 0) === 0;

    return NextResponse.json({
      customer,
      loans,
      closures: closuresRes.data ?? [],
      renewals: renewalsRes.data ?? [],
      canDelete,
      portfolioTotals,
      supersededLoanIds: Array.from(supersededLoanIds),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = updateCustomerSchema.parse(body);

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!existing) throw new Error("CUSTOMER_NOT_FOUND: Customer not found");

    if (
      parsed.full_name &&
      parsed.full_name.trim().toLowerCase() !== existing.full_name.trim().toLowerCase()
    ) {
      const allOthers = await fetchAllRows<{ id: string; full_name: string; customer_code: string }>(() =>
        admin.from("customers").select("id, full_name, customer_code").neq("id", id).order("id", { ascending: true })
      );
      const lookup = findMarathiCustomerMatches(parsed.full_name.trim(), allOthers, id);
      const dup = lookup.exactMatch ?? lookup.highConfidenceMatch;
      if (dup) {
        throw new Error(
          `DUPLICATE_CUSTOMER_NAME: Customer "${dup.full_name}" (${dup.customer_code}) already exists.`
        );
      }
    }

    const updatePayload: Record<string, unknown> = {
      updated_by: actor.userId,
    };
    if (parsed.full_name !== undefined) updatePayload.full_name = parsed.full_name.trim();
    if (parsed.mobile_number !== undefined) updatePayload.mobile_number = parsed.mobile_number;
    if (parsed.address !== undefined) updatePayload.address = parsed.address;
    if (parsed.registration_date !== undefined) updatePayload.registration_date = parsed.registration_date;
    if (parsed.reference_id !== undefined) updatePayload.reference_id = parsed.reference_id;
    if (parsed.notes !== undefined) updatePayload.notes = parsed.notes;
    if (parsed.status !== undefined) updatePayload.status = parsed.status;

    const { data: updated, error } = await admin
      .from("customers")
      .update(updatePayload)
      .eq("id", id)
      .select("*")
      .single();

    if (error || !updated) throw new Error(`DATABASE_ERROR: ${error?.message}`);

    await admin.from("audit_logs").insert({
      entity_type: "CUSTOMER",
      entity_id: id,
      action: parsed.status === "ARCHIVED" ? "CUSTOMER_ARCHIVED" : "CUSTOMER_UPDATED",
      original_value: existing,
      new_value: updated,
      reason: parsed.reason?.trim() || "Admin edited customer details",
      customer_id: id,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ customer: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const reason = searchParams.get("reason")?.trim() || "Admin deleted untagged customer";

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!existing) throw new Error("CUSTOMER_NOT_FOUND: Customer not found");

    // Verify customer is NOT tagged to any loan or financial records
    const [loansRes, paymentsRes, schedulesRes, closuresRes, renewalsRes, adjRes] = await Promise.all([
      admin.from("loans").select("id", { count: "exact", head: true }).eq("customer_id", id),
      admin.from("payment_transactions").select("id", { count: "exact", head: true }).eq("customer_id", id),
      admin.from("collection_schedules").select("id", { count: "exact", head: true }).eq("customer_id", id),
      admin.from("loan_closures").select("id", { count: "exact", head: true }).eq("customer_id", id),
      admin.from("loan_renewals").select("id", { count: "exact", head: true }).eq("customer_id", id),
      admin.from("financial_adjustments").select("id", { count: "exact", head: true }).eq("customer_id", id),
    ]);

    const hasHistory =
      (loansRes.count ?? 0) > 0 ||
      (paymentsRes.count ?? 0) > 0 ||
      (schedulesRes.count ?? 0) > 0 ||
      (closuresRes.count ?? 0) > 0 ||
      (renewalsRes.count ?? 0) > 0 ||
      (adjRes.count ?? 0) > 0;

    if (hasHistory) {
      return NextResponse.json(
        {
          error: "CUSTOMER_HAS_HISTORY",
          message:
            "This customer is tagged to loan(s) and cannot be deleted. Archive the customer instead.",
          message_mr:
            "हा ग्राहक कर्जाशी जोडलेला आहे, त्यामुळे हटवता येत नाही. त्याऐवजी ग्राहक संग्रहित (Archive) करा.",
        },
        { status: 409 }
      );
    }

    // Prefer atomic RPC from migration 008 if installed
    const { data: rpcDeleted, error: rpcErr } = await admin.rpc("delete_untagged_customer", {
      p_customer_id: id,
      p_actor_id: actor.userId,
      p_reason: reason,
    });

    if (!rpcErr && rpcDeleted) {
      return NextResponse.json({ deleted: true, customer: rpcDeleted });
    }

    if (rpcErr && !rpcErr.message.includes("Could not find the function")) {
      throw new Error(rpcErr.message);
    }

    // Direct fallback when migration 008 RPC isn't deployed yet
    const { error: delErr } = await admin.from("customers").delete().eq("id", id);
    if (delErr) {
      if (delErr.message.toLowerCase().includes("audit_logs_customer_id_fkey")) {
        return NextResponse.json(
          {
            error: "MIGRATION_REQUIRED",
            message:
              "Please run supabase/migrations/008_full_user_editing_and_delete.sql in Supabase SQL Editor to enable deleting untagged customers with existing audit logs.",
            message_mr:
              "कर्ज नसलेले ग्राहक हटवण्यासाठी कृपया Supabase SQL Editor मध्ये 008_full_user_editing_and_delete.sql ही फाइल रन करा.",
          },
          { status: 409 }
        );
      }
      throw new Error(`DATABASE_ERROR: ${delErr.message}`);
    }

    await admin.from("audit_logs").insert({
      entity_type: "CUSTOMER",
      entity_id: id,
      action: "CUSTOMER_DELETED",
      original_value: existing,
      reason,
      customer_id: null,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ deleted: true, customer: existing });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

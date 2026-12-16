import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminOverrideSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const { id: loanId } = await context.params;
    const body = await request.json();
    const parsed = adminOverrideSchema.parse(body);

    const admin = createAdminClient();

    if (parsed.entity_type === "COLLECTION_SCHEDULE") {
      const { data: sched } = await admin
        .from("collection_schedules")
        .select("*")
        .eq("id", parsed.entity_id)
        .eq("loan_id", loanId)
        .maybeSingle();

      if (!sched) throw new Error("SCHEDULE_NOT_FOUND: Schedule row not found");

      const updatePayload: Record<string, unknown> = {
        is_overridden: true,
        updated_by: actor.userId,
      };

      if (parsed.field_name === "scheduled_date") {
        updatePayload.scheduled_date = String(parsed.new_value);
      } else if (parsed.field_name === "expected_amount") {
        const val = Number(parsed.new_value);
        if (!Number.isFinite(val) || val < 0) {
          throw new Error("INVALID_AMOUNT: Expected amount cannot be negative");
        }
        updatePayload.expected_amount = val;
      } else if (parsed.field_name === "notes") {
        updatePayload.notes = String(parsed.new_value);
      }

      const { data: updated, error } = await admin
        .from("collection_schedules")
        .update(updatePayload)
        .eq("id", sched.id)
        .select("*")
        .single();

      if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

      await admin.rpc("recalculate_loan_balances", { p_loan_id: loanId });

      await admin.from("audit_logs").insert({
        entity_type: "COLLECTION_SCHEDULE",
        entity_id: sched.id,
        action: "ADMIN_OVERRIDE",
        field_name: parsed.field_name,
        original_value: { value: sched[parsed.field_name as keyof typeof sched] },
        new_value: { value: parsed.new_value },
        reason: parsed.reason,
        customer_id: sched.customer_id,
        loan_id: loanId,
        actor_profile_id: actor.userId,
        actor_role: actor.profile.role,
      });

      return NextResponse.json({ schedule: updated });
    }

    // LOAN override (permitted fields: daily_installment or notes)
    const { data: loan } = await admin
      .from("loans")
      .select("*")
      .eq("id", loanId)
      .maybeSingle();

    if (!loan) throw new Error("LOAN_NOT_FOUND: Loan not found");

    const updateLoan: Record<string, unknown> = {
      is_overridden: true,
      updated_by: actor.userId,
    };

    if (parsed.field_name === "daily_installment") {
      const val = Number(parsed.new_value);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error("INVALID_AMOUNT: Daily installment must be > 0");
      }
      updateLoan.daily_installment = val;
      updateLoan.total_contractual_repayment = val * Number(loan.duration_days);
    } else if (parsed.field_name === "notes") {
      updateLoan.notes = String(parsed.new_value);
    }

    const { data: updatedLoan, error: loanErr } = await admin
      .from("loans")
      .update(updateLoan)
      .eq("id", loanId)
      .select("*")
      .single();

    if (loanErr) throw new Error(`DATABASE_ERROR: ${loanErr.message}`);

    await admin.rpc("recalculate_loan_balances", { p_loan_id: loanId });

    await admin.from("audit_logs").insert({
      entity_type: "LOAN",
      entity_id: loanId,
      action: "ADMIN_OVERRIDE",
      field_name: parsed.field_name,
      original_value: { value: loan[parsed.field_name as keyof typeof loan] },
      new_value: { value: parsed.new_value },
      reason: parsed.reason,
      customer_id: loan.customer_id,
      loan_id: loanId,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ loan: updatedLoan });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

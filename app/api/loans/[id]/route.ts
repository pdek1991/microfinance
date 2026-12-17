import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";
import { editLoanAndCustomerSchema } from "@/lib/validation/schemas";
import { addDaysISO, getTodayIST } from "@/lib/calculations/date";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuthenticatedActor();
    const { id } = await context.params;
    const admin = createAdminClient();
    const todayIST = getTodayIST();

    const { data: loan, error } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    if (!loan) throw new Error("LOAN_NOT_FOUND: Loan not found");

    const [
      schedulesRes,
      txnsRes,
      reversalsRes,
      closuresRes,
      adjustmentsRes,
      renewalsRes,
      customerLoansRes,
    ] = await Promise.all([
      admin
        .from("collection_schedules")
        .select("*")
        .eq("loan_id", id)
        .order("day_number", { ascending: true }),
      admin
        .from("payment_transactions")
        .select("*")
        .eq("loan_id", id)
        .order("payment_date", { ascending: true })
        .order("created_at", { ascending: true }),
      admin
        .from("payment_reversals")
        .select("*")
        .eq("loan_id", id)
        .order("created_at", { ascending: false }),
      admin.from("loan_closures").select("*").eq("loan_id", id),
      admin
        .from("financial_adjustments")
        .select("*")
        .eq("loan_id", id)
        .order("created_at", { ascending: false }),
      admin
        .from("loan_renewals")
        .select("*")
        .or(`old_loan_id.eq.${id},new_loan_id.eq.${id}`),
      admin
        .from("loans")
        .select(
          "id, loan_code, term_number, plan_name_snapshot, start_date, expected_end_date, closed_date, status, total_contractual_repayment, total_actual_received, remaining_contractual_repayment"
        )
        .eq("customer_id", loan.customer_id)
        .order("term_number", { ascending: false })
        .order("created_at", { ascending: false }),
    ]);

    return NextResponse.json({
      loan: {
        ...loan,
        reconciliation: calculateLoanReconciliation(loan, todayIST),
      },
      schedules: schedulesRes.data ?? [],
      transactions: txnsRes.data ?? [],
      reversals: reversalsRes.data ?? [],
      closures: closuresRes.data ?? [],
      adjustments: adjustmentsRes.data ?? [],
      renewals: renewalsRes.data ?? [],
      customerLoans: customerLoansRes.data ?? [],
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
    const parsed = editLoanAndCustomerSchema.parse(body);

    const admin = createAdminClient();
    const todayIST = getTodayIST();

    // Try atomic RPC first (if 007 migration has been applied)
    const { data: rpcLoan, error: rpcErr } = await admin.rpc("edit_loan_and_customer", {
      p_loan_id: id,
      p_actor_id: actor.userId,
      p_customer_name: parsed.customer_name ?? null,
      p_principal_amount: parsed.principal_amount ?? null,
      p_total_repayment: parsed.total_contractual_repayment ?? null,
      p_daily_installment: parsed.daily_installment ?? null,
      p_duration_days: parsed.duration_days ?? null,
      p_notes: parsed.notes ?? null,
      p_reason: parsed.reason ?? "Admin edited loan details",
    });

    if (!rpcErr && rpcLoan) {
      return NextResponse.json({ loan: rpcLoan });
    }

    // Fallback when 007 RPC is not yet installed in DB (uses direct updates + recalculate_loan_balances)
    if (rpcErr && !rpcErr.message.includes("Could not find the function")) {
      throw new Error(rpcErr.message);
    }

    const { data: existingLoan, error: fetchErr } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr) throw new Error(`DATABASE_ERROR: ${fetchErr.message}`);
    if (!existingLoan) throw new Error("LOAN_NOT_FOUND: Loan not found");

    const existingCust = Array.isArray(existingLoan.customers)
      ? existingLoan.customers[0]
      : existingLoan.customers;

    // 1. Update Customer Name if provided & changed
    if (
      parsed.customer_name &&
      existingCust &&
      parsed.customer_name.trim().toLowerCase() !== existingCust.full_name.trim().toLowerCase()
    ) {
      const nextName = parsed.customer_name.trim();
      const { data: dup } = await admin
        .from("customers")
        .select("id")
        .ilike("full_name", nextName)
        .neq("id", existingLoan.customer_id)
        .maybeSingle();

      if (dup) {
        throw new Error(`DUPLICATE_CUSTOMER_NAME: Customer "${nextName}" already exists.`);
      }

      const { error: custErr } = await admin
        .from("customers")
        .update({ full_name: nextName, updated_by: actor.userId })
        .eq("id", existingLoan.customer_id);
      if (custErr) throw new Error(`DATABASE_ERROR: ${custErr.message}`);

      await admin.from("audit_logs").insert({
        entity_type: "CUSTOMER",
        entity_id: existingLoan.customer_id,
        action: "CUSTOMER_UPDATED",
        field_name: "full_name",
        original_value: { full_name: existingCust.full_name },
        new_value: { full_name: nextName },
        reason: parsed.reason,
        customer_id: existingLoan.customer_id,
        loan_id: id,
        actor_profile_id: actor.userId,
        actor_role: actor.profile.role,
      });
    } else if (parsed.customer_name && existingCust && parsed.customer_name.trim() !== existingCust.full_name) {
      // Casing-only update
      const nextName = parsed.customer_name.trim();
      await admin
        .from("customers")
        .update({ full_name: nextName, updated_by: actor.userId })
        .eq("id", existingLoan.customer_id);
    }

    // 2. Update Loan Amounts / Duration
    const nextPrincipal = parsed.principal_amount ?? Number(existingLoan.principal_amount);
    const nextDuration = parsed.duration_days ?? Number(existingLoan.duration_days);
    const nextDaily = parsed.daily_installment ?? Number(existingLoan.daily_installment);
    const nextTotal =
      parsed.total_contractual_repayment ?? Number(existingLoan.total_contractual_repayment);
    const nextEndDate = addDaysISO(existingLoan.start_date, nextDuration - 1);

    const { error: loanUpdErr } = await admin
      .from("loans")
      .update({
        principal_amount: nextPrincipal,
        daily_installment: nextDaily,
        duration_days: nextDuration,
        total_contractual_repayment: nextTotal,
        expected_end_date: nextEndDate,
        notes: parsed.notes !== undefined ? parsed.notes : existingLoan.notes,
        is_overridden: true,
        updated_by: actor.userId,
      })
      .eq("id", id);

    if (loanUpdErr) throw new Error(`DATABASE_ERROR: ${loanUpdErr.message}`);

    if (nextDaily !== Number(existingLoan.daily_installment)) {
      await admin
        .from("collection_schedules")
        .update({ expected_amount: nextDaily, updated_by: actor.userId })
        .eq("loan_id", id)
        .eq("status", "PENDING")
        .eq("actual_received_amount", 0);
    }

    if (nextDuration > Number(existingLoan.duration_days)) {
      const inserts = [];
      for (let d = Number(existingLoan.duration_days) + 1; d <= nextDuration; d++) {
        inserts.push({
          loan_id: id,
          customer_id: existingLoan.customer_id,
          day_number: d,
          scheduled_date: addDaysISO(existingLoan.start_date, d - 1),
          expected_amount: nextDaily,
          actual_received_amount: 0,
          running_contractual_balance: nextTotal,
          status: "PENDING",
          created_by: actor.userId,
          updated_by: actor.userId,
        });
      }
      if (inserts.length > 0) {
        await admin
          .from("collection_schedules")
          .upsert(inserts, { onConflict: "loan_id,day_number", ignoreDuplicates: true });
      }
    } else if (nextDuration < Number(existingLoan.duration_days)) {
      await admin
        .from("collection_schedules")
        .update({ status: "CANCELLED", updated_by: actor.userId })
        .eq("loan_id", id)
        .gt("day_number", nextDuration)
        .eq("status", "PENDING")
        .eq("actual_received_amount", 0);
    }

    await admin.rpc("recalculate_loan_balances", { p_loan_id: id });

    const { data: updatedLoan } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .single();

    if (updatedLoan && (updatedLoan.status === "ACTIVE" || updatedLoan.status === "COMPLETED")) {
      const rem = Number(updatedLoan.remaining_contractual_repayment);
      if (rem <= 0 || nextEndDate < todayIST) {
        await admin
          .from("loans")
          .update({
            status: "COMPLETED",
            closed_date: updatedLoan.closed_date ?? (nextEndDate <= todayIST ? nextEndDate : todayIST),
            updated_by: actor.userId,
          })
          .eq("id", id);
      } else if (rem > 0 && nextEndDate >= todayIST && updatedLoan.status === "COMPLETED") {
        const { data: otherActive } = await admin
          .from("loans")
          .select("id")
          .eq("customer_id", updatedLoan.customer_id)
          .eq("status", "ACTIVE")
          .neq("id", id)
          .maybeSingle();
        if (!otherActive) {
          await admin
            .from("loans")
            .update({ status: "ACTIVE", closed_date: null, updated_by: actor.userId })
            .eq("id", id);
        }
      }
    }

    await admin.from("audit_logs").insert({
      entity_type: "LOAN",
      entity_id: id,
      action: "LOAN_EDITED",
      original_value: {
        principal_amount: existingLoan.principal_amount,
        daily_installment: existingLoan.daily_installment,
        duration_days: existingLoan.duration_days,
        total_contractual_repayment: existingLoan.total_contractual_repayment,
      },
      new_value: {
        principal_amount: nextPrincipal,
        daily_installment: nextDaily,
        duration_days: nextDuration,
        total_contractual_repayment: nextTotal,
      },
      reason: parsed.reason,
      customer_id: existingLoan.customer_id,
      loan_id: id,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    const { data: finalLoan } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .single();

    return NextResponse.json({ loan: finalLoan });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

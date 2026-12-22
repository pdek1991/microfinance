import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysISO, getTodayIST } from "@/lib/calculations/date";
import {
  markNewLoanPaidFromStart,
  refreshApprovalTotalsForDate,
  syncTenureCompletions,
} from "@/lib/collections/backfill";
import { ensureLoanPlanExists } from "@/lib/loans/ensure-plan";

export interface CreateLoanSafeInput {
  customerId: string;
  planId?: string | null;
  planName?: string | null;
  principalAmount?: number | null;
  dailyInstallment?: number | null;
  durationDays?: number | null;
  totalRepayment?: number | null;
  startDate: string;
  historicalReceived?: number;
  markPaidFromStart?: boolean;
  notes?: string | null;
  actorId: string;
}

/**
 * Creates a loan + daily schedules safely across both DB variants:
 * - Always passes all 12 arguments (including p_mark_paid_from_start) so PostgreSQL
 *   never fails with PGRST203 overload ambiguity between the 11-arg and 12-arg signatures.
 * - Falls back to direct creation if the RPC signature isn't found or is ambiguous.
 * - Respects markPaidFromStart=false strictly and refreshes approved daily totals.
 */
export async function createLoanWithScheduleSafe(
  admin: SupabaseClient,
  input: CreateLoanSafeInput
) {
  const todayIST = getTodayIST();
  const markPaid = input.markPaidFromStart !== false;
  const historicalReceived = Number(input.historicalReceived ?? 0);

  // Auto-match or auto-create & persist a reusable Loan Plan whenever planId is omitted (Custom Plan / Bulk)
  let resolvedPlanId = input.planId ?? null;
  let resolvedPlanName = input.planName ?? null;
  if (!resolvedPlanId && input.principalAmount && input.dailyInstallment && input.durationDays) {
    const ensured = await ensureLoanPlanExists(admin, {
      principalAmount: input.principalAmount,
      dailyInstallment: input.dailyInstallment,
      durationDays: input.durationDays,
      totalRepayment: input.totalRepayment,
      actorId: input.actorId,
    });
    resolvedPlanId = ensured.plan.id;
    resolvedPlanName = ensured.plan.name;
  }

  const rpcPayload = {
    p_customer_id: input.customerId,
    p_plan_id: resolvedPlanId,
    p_start_date: input.startDate,
    p_notes: input.notes ?? null,
    p_actor_id: input.actorId,
    p_principal_amount: input.principalAmount ?? null,
    p_daily_installment: input.dailyInstallment ?? null,
    p_duration_days: input.durationDays ?? null,
    p_total_repayment: input.totalRepayment ?? null,
    p_plan_name: resolvedPlanName,
    p_historical_received: historicalReceived,
    p_mark_paid_from_start: markPaid,
  };

  let createdLoan: Record<string, unknown> | null = null;
  const { data: rpcLoan, error: rpcErr } = await admin.rpc(
    "create_loan_with_schedule",
    rpcPayload
  );

  if (!rpcErr && rpcLoan) {
    createdLoan = rpcLoan as Record<string, unknown>;
  } else {
    const errMsg = rpcErr?.message ?? "";
    const isSignatureOrOverloadErr =
      errMsg.includes("Could not find the function") ||
      errMsg.includes("Could not choose the best candidate function") ||
      errMsg.includes("is not unique") ||
      rpcErr?.code === "PGRST202" ||
      rpcErr?.code === "PGRST203";

    if (!isSignatureOrOverloadErr) {
      throw new Error(errMsg || "DATABASE_ERROR: Failed to create loan");
    }

    // Safe direct creation fallback (zero RPC overload dependency)
    createdLoan = await createLoanDirectly(admin, input, todayIST, markPaid, historicalReceived);
  }

  const loanId = String(createdLoan.id ?? "");
  if (!loanId) {
    throw new Error("DATABASE_ERROR: Created loan missing ID");
  }

  // Ensure start-date payments exist & refresh already-APPROVED daily totals
  if (markPaid && historicalReceived === 0) {
    await markNewLoanPaidFromStart(admin, loanId, input.actorId, todayIST);
    if (input.startDate <= todayIST) {
      const endDate = String(createdLoan.expected_end_date ?? todayIST);
      const upper = endDate < todayIST ? endDate : todayIST;
      const { data: existingApps } = await admin
        .from("daily_collection_approvals")
        .select("collection_date")
        .gte("collection_date", input.startDate)
        .lte("collection_date", upper)
        .eq("status", "APPROVED");
      for (const app of existingApps ?? []) {
        await refreshApprovalTotalsForDate(admin, app.collection_date, input.actorId);
      }
    }
  } else {
    await syncTenureCompletions(admin, todayIST, input.actorId);
  }

  const { data: refreshed } = await admin
    .from("loans")
    .select("*")
    .eq("id", loanId)
    .maybeSingle();

  return refreshed ?? createdLoan;
}

async function createLoanDirectly(
  admin: SupabaseClient,
  input: CreateLoanSafeInput,
  todayIST: string,
  markPaid: boolean,
  historicalReceived: number
): Promise<Record<string, unknown>> {
  const { data: customer } = await admin
    .from("customers")
    .select("id, status")
    .eq("id", input.customerId)
    .maybeSingle();

  if (!customer) {
    throw new Error("CUSTOMER_NOT_FOUND: Customer does not exist");
  }
  if (customer.status !== "ACTIVE") {
    throw new Error("CUSTOMER_ARCHIVED: Cannot create loan for archived customer");
  }

  const { data: activeLoan } = await admin
    .from("loans")
    .select("id, loan_code, remaining_contractual_repayment")
    .eq("customer_id", input.customerId)
    .eq("status", "ACTIVE")
    .maybeSingle();

  if (activeLoan) {
    throw new Error(
      `ACTIVE_LOAN_EXISTS: Customer already has active loan ${activeLoan.loan_code} with remaining repayment ${activeLoan.remaining_contractual_repayment}`
    );
  }

  let principal = input.principalAmount ?? null;
  let daily = input.dailyInstallment ?? null;
  let duration = input.durationDays ?? null;
  let total = input.totalRepayment ?? null;
  let planName = input.planName?.trim() || null;

  if (input.planId) {
    const { data: plan } = await admin
      .from("loan_plans")
      .select("*")
      .eq("id", input.planId)
      .maybeSingle();
    if (!plan) {
      throw new Error("PLAN_NOT_FOUND: Loan plan does not exist");
    }
    principal = principal ?? (Number(plan.principal_amount) > 0 ? Number(plan.principal_amount) : Number(plan.total_contractual_repayment));
    daily = daily ?? Number(plan.daily_installment);
    duration = duration ?? Number(plan.duration_days);
    total = total ?? Number(plan.total_contractual_repayment);
    planName = planName || String(plan.name);
  }

  if (!principal || !daily || !duration || principal <= 0 || daily <= 0 || duration <= 0) {
    throw new Error("VALIDATION_ERROR: Principal, daily installment, and duration are required");
  }
  total = total && total > 0 ? total : daily * duration;
  planName = planName || `${duration} Days Plan`;

  const { data: prevLoans } = await admin
    .from("loans")
    .select("term_number")
    .eq("customer_id", input.customerId)
    .order("term_number", { ascending: false })
    .limit(1);

  const termNumber = ((prevLoans?.[0]?.term_number as number | undefined) ?? 0) + 1;
  const expectedEndDate = addDaysISO(input.startDate, duration - 1);

  const { data: insertedLoan, error: insertErr } = await admin
    .from("loans")
    .insert({
      customer_id: input.customerId,
      plan_id: input.planId ?? null,
      term_number: termNumber,
      plan_name_snapshot: planName,
      principal_amount: principal,
      daily_installment: daily,
      duration_days: duration,
      total_contractual_repayment: total,
      total_actual_received: 0,
      total_approved_adjustments: 0,
      remaining_contractual_repayment: total,
      start_date: input.startDate,
      expected_end_date: expectedEndDate,
      status: "ACTIVE",
      notes: input.notes ?? null,
      created_by: input.actorId,
      updated_by: input.actorId,
    })
    .select("*")
    .single();

  if (insertErr || !insertedLoan) {
    throw new Error(`DATABASE_ERROR: ${insertErr?.message ?? "Could not insert loan"}`);
  }

  // Generate schedules
  const schedRows = [];
  for (let d = 1; d <= duration; d++) {
    schedRows.push({
      loan_id: insertedLoan.id,
      customer_id: input.customerId,
      day_number: d,
      scheduled_date: addDaysISO(input.startDate, d - 1),
      expected_amount: daily,
      actual_received_amount: 0,
      running_contractual_balance: total,
      status: "PENDING",
      created_by: input.actorId,
      updated_by: input.actorId,
    });
  }
  for (let i = 0; i < schedRows.length; i += 200) {
    const { error: sErr } = await admin
      .from("collection_schedules")
      .upsert(schedRows.slice(i, i + 200), { onConflict: "loan_id,day_number", ignoreDuplicates: true });
    if (sErr) throw new Error(`DATABASE_ERROR: ${sErr.message}`);
  }

  // Apply historical opening amount if provided
  if (historicalReceived > 0) {
    const { data: createdScheds } = await admin
      .from("collection_schedules")
      .select("id, day_number, scheduled_date, expected_amount")
      .eq("loan_id", insertedLoan.id)
      .order("day_number", { ascending: true });

    let remainingHist = historicalReceived;
    const histTxns = [];
    for (const s of createdScheds ?? []) {
      if (remainingHist <= 0) break;
      const payAmt =
        s.day_number === duration
          ? remainingHist
          : Math.min(remainingHist, Number(s.expected_amount));
      if (payAmt > 0) {
        histTxns.push({
          customer_id: input.customerId,
          loan_id: insertedLoan.id,
          schedule_id: s.id,
          payment_date: s.scheduled_date,
          amount: payAmt,
          payment_mode: "CASH",
          payment_channel: "HISTORICAL_OPENING",
          idempotency_key: `HIST-${insertedLoan.id}-${s.day_number}`,
          status: "COMMITTED",
          entered_by: input.actorId,
          approved_by: input.actorId,
          notes: "Historical opening recovery",
        });
        remainingHist = Math.round((remainingHist - payAmt) * 100) / 100;
      }
    }
    if (histTxns.length > 0) {
      for (let i = 0; i < histTxns.length; i += 200) {
        await admin
          .from("payment_transactions")
          .upsert(histTxns.slice(i, i + 200), { onConflict: "idempotency_key", ignoreDuplicates: true });
      }
    }
  } else if (markPaid && input.startDate <= todayIST) {
    await markNewLoanPaidFromStart(admin, insertedLoan.id, input.actorId, todayIST);
  }

  await admin.rpc("recalculate_loan_balances", { p_loan_id: insertedLoan.id });
  await syncTenureCompletions(admin, todayIST, input.actorId);

  const { data: finalLoan } = await admin
    .from("loans")
    .select("*")
    .eq("id", insertedLoan.id)
    .single();

  await admin.from("audit_logs").insert({
    entity_type: "LOAN",
    entity_id: insertedLoan.id,
    action: "LOAN_CREATED",
    new_value: finalLoan ?? insertedLoan,
    reason:
      input.notes ??
      (historicalReceived > 0 ? "Historical loan onboarded" : "New loan originated"),
    customer_id: input.customerId,
    loan_id: insertedLoan.id,
    actor_profile_id: input.actorId,
  });

  return (finalLoan ?? insertedLoan) as Record<string, unknown>;
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRupeesToPaise } from "@/lib/calculations/money";
import { formatINR } from "@/lib/calculations/money";
import type { LoanPlan } from "@/types/database";

export interface EnsurePlanInput {
  principalAmount: number;
  dailyInstallment: number;
  durationDays: number;
  totalRepayment?: number | null;
  actorId: string;
}

export interface EnsuredPlanResult {
  plan: LoanPlan;
  createdNew: boolean;
}

/**
 * Finds an existing active Loan Plan matching (duration_days, daily_installment, principal_amount)
 * or creates & persists a new reusable Loan Plan automatically when none matches.
 */
export async function ensureLoanPlanExists(
  admin: SupabaseClient,
  input: EnsurePlanInput
): Promise<EnsuredPlanResult> {
  const principal = Number(input.principalAmount);
  const daily = Number(input.dailyInstallment);
  const duration = Number(input.durationDays);
  const total =
    input.totalRepayment && Number(input.totalRepayment) > 0
      ? Number(input.totalRepayment)
      : Math.round(daily * duration * 100) / 100;

  if (principal <= 0 || daily <= 0 || !Number.isInteger(duration) || duration <= 0) {
    throw new Error("VALIDATION_ERROR: Principal, daily installment, and duration are required to match or create a loan plan");
  }

  const { data: existingPlans } = await admin
    .from("loan_plans")
    .select("*")
    .eq("is_active", true);

  const plans = (existingPlans ?? []) as LoanPlan[];
  const pPaise = parseRupeesToPaise(principal);
  const dPaise = parseRupeesToPaise(daily);

  // 1. Exact match (duration + daily + principal)
  const exact = plans.find(
    (p) =>
      Number(p.duration_days) === duration &&
      parseRupeesToPaise(p.daily_installment) === dPaise &&
      (Number(p.principal_amount) === 0 || parseRupeesToPaise(p.principal_amount) === pPaise)
  );
  if (exact) return { plan: exact, createdNew: false };

  // 2. Fallback deterministic code & unique name
  const pK = principal % 1000 === 0 ? `${principal / 1000}K` : String(Math.round(principal));
  const dStr = daily % 1 === 0 ? String(Math.round(daily)) : String(daily).replace(".", "P");
  const baseCode = `AUTO-${pK}-${duration}D-${dStr}`;
  const baseName = `${formatINR(principal)} Plan (${formatINR(daily)} × ${duration} days)`;
  const baseNameMr = `${formatINR(principal)} योजना (${formatINR(daily)} × ${duration} दिवस)`;

  // Check if a plan with this code already exists (even inactive)
  const { data: byCode } = await admin
    .from("loan_plans")
    .select("*")
    .eq("plan_code", baseCode)
    .maybeSingle();
  if (byCode) {
    if (!byCode.is_active) {
      await admin.from("loan_plans").update({ is_active: true }).eq("id", byCode.id);
    }
    return { plan: byCode as LoanPlan, createdNew: false };
  }

  const { data: inserted, error } = await admin
    .from("loan_plans")
    .insert({
      plan_uid: "",
      plan_code: baseCode,
      name: baseName,
      name_mr: baseNameMr,
      duration_days: duration,
      principal_amount: principal,
      daily_installment: daily,
      total_contractual_repayment: total,
      is_active: true,
      created_by: input.actorId,
      updated_by: input.actorId,
    })
    .select("*")
    .single();

  if (error || !inserted) {
    // Handle concurrent insert race gracefully
    const { data: retry } = await admin
      .from("loan_plans")
      .select("*")
      .eq("plan_code", baseCode)
      .maybeSingle();
    if (retry) return { plan: retry as LoanPlan, createdNew: false };
    throw new Error(`DATABASE_ERROR: Could not auto-create loan plan: ${error?.message}`);
  }

  await admin.from("audit_logs").insert({
    entity_type: "LOAN_PLAN",
    entity_id: inserted.id,
    action: "LOAN_PLAN_AUTO_CREATED",
    new_value: {
      plan_uid: inserted.plan_uid,
      plan_code: inserted.plan_code,
      name: inserted.name,
      principal_amount: principal,
      daily_installment: daily,
      duration_days: duration,
      total_contractual_repayment: total,
    },
    reason: `Auto-created reusable loan plan (${formatINR(daily)} × ${duration} days)`,
    actor_profile_id: input.actorId,
    actor_role: "ADMIN",
  });

  return { plan: inserted as LoanPlan, createdNew: true };
}

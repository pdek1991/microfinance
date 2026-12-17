import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLoanPlanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET() {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("loan_plans")
      .select("*")
      .order("duration_days", { ascending: true })
      .order("created_at", { ascending: false });

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    return NextResponse.json({ plans: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createLoanPlanSchema.parse(body);

    const admin = createAdminClient();
    const normalizedCode = parsed.plan_code.trim().toUpperCase();
    const normalizedName = parsed.name.trim();

    // Check duplicate plan_code
    const { data: existingCode } = await admin
      .from("loan_plans")
      .select("id")
      .ilike("plan_code", normalizedCode)
      .maybeSingle();

    if (existingCode) {
      throw new Error(`DUPLICATE_PLAN_CODE: Plan code "${normalizedCode}" already exists.`);
    }

    // Check duplicate name
    const { data: existingName } = await admin
      .from("loan_plans")
      .select("id")
      .ilike("name", normalizedName)
      .maybeSingle();

    if (existingName) {
      throw new Error(`DUPLICATE_PLAN_NAME: Plan name "${normalizedName}" already exists.`);
    }

    const totalRepayment = parsed.total_contractual_repayment;
    const dailyInstallment =
      parsed.daily_installment ??
      Math.round((totalRepayment / parsed.duration_days) * 100) / 100;
    const principalAmount = parsed.principal_amount ?? 0;

    const { data, error } = await admin
      .from("loan_plans")
      .insert({
        plan_uid: "", // Trigger assigns alphanumeric ID based on duration_days (e.g. LP45D0001)
        plan_code: normalizedCode,
        name: normalizedName,
        name_mr: parsed.name_mr?.trim() || normalizedName,
        duration_days: parsed.duration_days,
        principal_amount: principalAmount,
        daily_installment: dailyInstallment,
        total_contractual_repayment: totalRepayment,
        is_active: parsed.is_active ?? true,
        created_by: actor.userId,
        updated_by: actor.userId,
      })
      .select("*")
      .single();

    if (error || !data) throw new Error(`DATABASE_ERROR: ${error?.message}`);

    await admin.from("audit_logs").insert({
      entity_type: "LOAN_PLAN",
      entity_id: data.id,
      action: "LOAN_PLAN_CREATED",
      new_value: data,
      reason: `Created plan ${data.plan_uid} (${data.plan_code})`,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ plan: data }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

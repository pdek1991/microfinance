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
      .order("principal_amount", { ascending: false });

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
    const { data, error } = await admin
      .from("loan_plans")
      .insert({
        plan_code: parsed.plan_code.toUpperCase(),
        name: parsed.name,
        name_mr: parsed.name_mr,
        principal_amount: parsed.principal_amount,
        daily_installment: parsed.daily_installment,
        duration_days: parsed.duration_days,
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
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ plan: data }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateLoanPlanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = updateLoanPlanSchema.parse(body);

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("loan_plans")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!existing) throw new Error("PLAN_NOT_FOUND: Loan plan not found");

    if (parsed.name && parsed.name.trim().toLowerCase() !== existing.name.trim().toLowerCase()) {
      const { data: dupName } = await admin
        .from("loan_plans")
        .select("id")
        .ilike("name", parsed.name.trim())
        .neq("id", id)
        .maybeSingle();
      if (dupName) {
        throw new Error(`DUPLICATE_PLAN_NAME: Plan name "${parsed.name}" already exists.`);
      }
    }

    const { data: updated, error } = await admin
      .from("loan_plans")
      .update({
        ...parsed,
        updated_by: actor.userId,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (error || !updated) throw new Error(`DATABASE_ERROR: ${error?.message}`);

    await admin.from("audit_logs").insert({
      entity_type: "LOAN_PLAN",
      entity_id: id,
      action: "LOAN_PLAN_UPDATED",
      original_value: existing,
      new_value: updated,
      reason: "Plan updated for future loans only (existing loan snapshots preserved)",
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ plan: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

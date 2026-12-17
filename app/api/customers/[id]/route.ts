import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateCustomerSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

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

    const { data: loans } = await admin
      .from("loans")
      .select("*")
      .eq("customer_id", id)
      .order("term_number", { ascending: false })
      .order("created_at", { ascending: false });

    const { data: closures } = await admin
      .from("loan_closures")
      .select("*")
      .eq("customer_id", id)
      .order("created_at", { ascending: false });

    const { data: renewals } = await admin
      .from("loan_renewals")
      .select("*")
      .eq("customer_id", id)
      .order("created_at", { ascending: false });

    return NextResponse.json({
      customer,
      loans: loans ?? [],
      closures: closures ?? [],
      renewals: renewals ?? [],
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
      const { data: dup } = await admin
        .from("customers")
        .select("id")
        .ilike("full_name", parsed.full_name.trim())
        .neq("id", id)
        .maybeSingle();
      if (dup) {
        throw new Error(
          `DUPLICATE_CUSTOMER_NAME: Customer "${parsed.full_name.trim()}" already exists.`
        );
      }
    }

    const { data: updated, error } = await admin
      .from("customers")
      .update({
        ...parsed,
        full_name: parsed.full_name ? parsed.full_name.trim() : undefined,
        updated_by: actor.userId,
      })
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
      customer_id: id,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ customer: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createCustomerSchema } from "@/lib/validation/schemas";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() ?? "";
    const status = searchParams.get("status") ?? "ALL";

    let query = admin
      .from("customers")
      .select("*, loans(id, loan_code, status, remaining_contractual_repayment)")
      .order("created_at", { ascending: false });

    if (status !== "ALL") {
      query = query.eq("status", status);
    }

    if (q) {
      query = query.or(
        `full_name.ilike.%${q}%,mobile_number.ilike.%${q}%,customer_code.ilike.%${q}%`
      );
    }

    const { data, error } = await query;
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    return NextResponse.json({ customers: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "STAFF"]);
    const body = await request.json();
    const parsed = createCustomerSchema.parse(body);

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("customers")
      .insert({
        full_name: parsed.full_name,
        mobile_number: parsed.mobile_number,
        address: parsed.address,
        registration_date: parsed.registration_date ?? getTodayIST(),
        reference_id: parsed.reference_id ?? null,
        notes: parsed.notes ?? null,
        created_by: actor.userId,
        updated_by: actor.userId,
      })
      .select("*")
      .single();

    if (error || !data) throw new Error(`DATABASE_ERROR: ${error?.message}`);

    await admin.from("audit_logs").insert({
      entity_type: "CUSTOMER",
      entity_id: data.id,
      action: "CUSTOMER_CREATED",
      new_value: data,
      customer_id: data.id,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ customer: data }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

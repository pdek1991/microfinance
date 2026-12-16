import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateUserRoleSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET() {
  try {
    await requireRole(["ADMIN"]);
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    return NextResponse.json({ users: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = updateUserRoleSchema.parse(body);

    if (parsed.profile_id === actor.userId && parsed.role !== actor.profile.role) {
      return NextResponse.json(
        {
          error: "FORBIDDEN",
          message: "No user can change their own role.",
          message_mr: "सुरक्षा नियमानुसार कोणताही वापरकर्ता स्वतःची भूमिका बदलू शकत नाही.",
        },
        { status: 403 }
      );
    }

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("profiles")
      .select("*")
      .eq("id", parsed.profile_id)
      .single();

    if (!existing) throw new Error("USER_NOT_FOUND: Profile not found");

    const { data: updated, error } = await admin
      .from("profiles")
      .update({ role: parsed.role, is_active: parsed.is_active })
      .eq("id", parsed.profile_id)
      .select("*")
      .single();

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    await admin.from("audit_logs").insert({
      entity_type: "PROFILE",
      entity_id: parsed.profile_id,
      action: "USER_ROLE_UPDATED",
      field_name: "role",
      original_value: { role: existing.role, is_active: existing.is_active },
      new_value: { role: parsed.role, is_active: parsed.is_active },
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ user: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

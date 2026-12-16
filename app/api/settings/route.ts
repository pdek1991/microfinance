import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET() {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("application_settings")
      .select("*")
      .order("setting_key", { ascending: true });
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    return NextResponse.json({ settings: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = (await request.json()) as {
      company_profile?: { name_mr: string; name_en: string; tagline_mr?: string; tagline_en?: string };
      telegram_direct_single_pay?: { enabled: boolean };
    };
    const admin = createAdminClient();

    if (body.company_profile) {
      await admin
        .from("application_settings")
        .upsert(
          {
            setting_key: "company_profile",
            setting_value: body.company_profile,
            updated_by: actor.userId,
          },
          { onConflict: "setting_key" }
        );
    }

    if (body.telegram_direct_single_pay !== undefined) {
      await admin
        .from("application_settings")
        .upsert(
          {
            setting_key: "telegram_direct_single_pay",
            setting_value: body.telegram_direct_single_pay,
            updated_by: actor.userId,
          },
          { onConflict: "setting_key" }
        );
    }

    await admin.from("audit_logs").insert({
      entity_type: "APPLICATION_SETTINGS",
      action: "SETTINGS_UPDATED",
      new_value: body,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

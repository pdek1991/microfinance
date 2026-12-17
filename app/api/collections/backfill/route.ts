import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { runPaymentsBackfill } from "@/lib/collections/backfill";

/**
 * POST /api/collections/backfill
 * Marks all PENDING schedules from loan start_date up to todayIST as PAID
 * without removing any existing approved dates or MISSED entries.
 */
export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json().catch(() => ({}));
    const upToDate =
      typeof body?.up_to_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.up_to_date)
        ? body.up_to_date
        : getTodayIST();
    const autoApproveDates = Boolean(body?.auto_approve_dates);

    const admin = createAdminClient();
    const result = await runPaymentsBackfill(admin, {
      upToDate,
      autoApproveDates,
      actorId: actor.userId,
    });

    await admin.from("audit_logs").insert({
      entity_type: "SYSTEM",
      action: "MANUAL_BACKFILL_SYNC",
      new_value: { up_to_date: upToDate, ...result },
      reason: "Admin synced daily payments from loan start dates till date",
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

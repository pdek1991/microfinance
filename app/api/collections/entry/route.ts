import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { upsertDailyEntrySchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = upsertDailyEntrySchema.parse(body);

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("upsert_daily_collection_entry", {
      p_loan_id: parsed.loan_id,
      p_collection_date: parsed.collection_date,
      p_amount: parsed.amount,
      p_payment_mode: parsed.payment_mode,
      p_is_auto: parsed.is_auto,
      p_notes: parsed.notes ?? null,
      p_actor_id: actor.userId,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ schedule: data });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

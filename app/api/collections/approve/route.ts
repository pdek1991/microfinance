import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { approveDailyCollectionSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = approveDailyCollectionSchema.parse(body);

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("approve_daily_collection", {
      p_collection_date: parsed.collection_date,
      p_entries: parsed.entries,
      p_actor_id: actor.userId,
      p_notes: parsed.notes ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ approval: data });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

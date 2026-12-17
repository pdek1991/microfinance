import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { approveDailyCollectionSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { syncTenureCompletions } from "@/lib/collections/backfill";
import { sendDailyPdfReportToTelegram } from "@/lib/telegram/notify";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = approveDailyCollectionSchema.parse(body);
    const lang = body?.lang === "en" ? "en" : "mr";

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

    // Close any loans whose tenure finished on/before collection_date or balance hit 0
    const loansClosed = await syncTenureCompletions(
      admin,
      parsed.collection_date,
      actor.userId
    );

    // Automatically generate & send colorful all-users daily transaction PDF to Telegram
    const telegram = await sendDailyPdfReportToTelegram(admin, {
      fromISO: parsed.collection_date,
      toISO: parsed.collection_date,
      scope: "all",
      approvalId: data?.id ?? null,
      actorId: actor.userId,
      notificationType: "DAILY_APPROVAL_PDF",
      lang,
    });

    return NextResponse.json({ approval: data, loansClosed, telegram });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

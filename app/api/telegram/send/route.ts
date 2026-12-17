import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { telegramSendSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { sendDailyPdfReportToTelegram } from "@/lib/telegram/notify";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = telegramSendSchema.parse(body);

    const admin = createAdminClient();
    const result = await sendDailyPdfReportToTelegram(admin, {
      fromISO: parsed.from,
      toISO: parsed.to ?? parsed.from,
      scope: parsed.scope,
      customerId: parsed.customer_id ?? null,
      loanId: parsed.loan_id ?? null,
      actorId: actor.userId,
      notificationType: "MANUAL_REPORT_PDF",
      lang: parsed.lang,
      forceSend: true,
    });

    return NextResponse.json({ telegram: result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

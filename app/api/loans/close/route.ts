import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import {
  createLiveTelegramTransport,
  sendAndLogNotification,
} from "@/lib/telegram/service";
import { formatMarathiClosureNotice } from "@/lib/telegram/marathi-messages";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = closeLoanSchema.parse(body);

    const admin = createAdminClient();
    const { data: closure, error } = await admin.rpc("close_or_preclose_loan", {
      p_loan_id: parsed.loan_id,
      p_closure_type: parsed.closure_type,
      p_closure_date: parsed.closure_date,
      p_settlement_amount: parsed.settlement_amount,
      p_adjustment_amount: parsed.adjustment_amount,
      p_adjustment_reason: parsed.adjustment_reason ?? null,
      p_payment_mode: parsed.payment_mode,
      p_payment_reference: parsed.payment_reference ?? null,
      p_remarks: parsed.remarks ?? null,
      p_actor_id: actor.userId,
      p_idempotency_key: parsed.idempotency_key ?? null,
    });

    if (error || !closure) {
      throw new Error(error?.message ?? "DATABASE_ERROR: Closure failed");
    }

    // Notify authorized Telegram group AFTER DB commit
    const { data: loan } = await admin
      .from("loans")
      .select("loan_code, customers(full_name)")
      .eq("id", parsed.loan_id)
      .single();

    const { data: group } = await admin
      .from("telegram_authorized_groups")
      .select("telegram_group_id")
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();

    const targetGroupId =
      group?.telegram_group_id ??
      (process.env.TELEGRAM_GROUP_ID ? Number.parseInt(process.env.TELEGRAM_GROUP_ID, 10) : null);

    if (targetGroupId && loan && process.env.TELEGRAM_BOT_TOKEN) {
      const custObj = Array.isArray(loan.customers) ? loan.customers[0] : loan.customers;
      await sendAndLogNotification({
        transport: createLiveTelegramTransport(),
        groupId: targetGroupId,
        notificationType: "CLOSURE_NOTICE",
        messageText: formatMarathiClosureNotice({
          customerName: custObj?.full_name ?? "ग्राहक",
          loanCode: loan.loan_code,
          closureType: parsed.closure_type,
          closureDateISO: parsed.closure_date,
          settlementAmount: parsed.settlement_amount,
          adjustmentAmount: parsed.adjustment_amount,
        }),
      });
    }

    return NextResponse.json({ closure }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

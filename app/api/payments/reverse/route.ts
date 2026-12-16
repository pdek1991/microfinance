import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { reversePaymentSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = reversePaymentSchema.parse(body);

    const admin = createAdminClient();
    const { data: reversal, error } = await admin.rpc("reverse_payment_transaction", {
      p_transaction_id: parsed.transaction_id,
      p_reason: parsed.reason,
      p_actor_id: actor.userId,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ reversal }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

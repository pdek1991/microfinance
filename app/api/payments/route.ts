import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { postPaymentSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const loanId = searchParams.get("loanId");
    const date = searchParams.get("date");

    let query = admin
      .from("payment_transactions")
      .select("*, customers(customer_code, full_name), loans(loan_code)")
      .order("created_at", { ascending: false })
      .limit(200);

    if (loanId) query = query.eq("loan_id", loanId);
    if (date) query = query.eq("payment_date", date);

    const { data, error } = await query;
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    return NextResponse.json({ transactions: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "STAFF"]);
    const body = await request.json();
    const parsed = postPaymentSchema.parse(body);

    const admin = createAdminClient();

    // Check same-day existing transactions first to return clear duplicate warning if not explicitly approved additional payment
    const { data: existingSameDay } = await admin
      .from("payment_transactions")
      .select("id, txn_code, amount")
      .eq("loan_id", parsed.loan_id)
      .eq("payment_date", parsed.payment_date)
      .eq("status", "COMMITTED");

    if (existingSameDay && existingSameDay.length > 0) {
      if (!parsed.is_additional_payment) {
        const existingSum = existingSameDay.reduce((a, b) => a + Number(b.amount), 0);
        return NextResponse.json(
          {
            error: "DUPLICATE_PAYMENT",
            existingAmount: existingSum,
            message: `Payment of ₹${existingSum} already recorded for ${parsed.payment_date}. Select Additional Payment with Admin approval to add another payment.`,
            message_mr: `या दिनांकासाठी (${parsed.payment_date}) आधीच ₹${existingSum} जमा आहेत. अतिरिक्त पेमेंटसाठी प्रशासक मंजुरी व कारण आवश्यक आहे.`,
          },
          { status: 409 }
        );
      }

      if (actor.profile.role !== "ADMIN") {
        return NextResponse.json(
          {
            error: "FORBIDDEN",
            message: "Only ADMIN can approve an additional same-day payment.",
            message_mr: "त्याच दिवशी अतिरिक्त पेमेंट मंजूर करण्याचा अधिकार केवळ ADMIN ला आहे.",
          },
          { status: 403 }
        );
      }

      if (!parsed.additional_payment_reason?.trim()) {
        return NextResponse.json(
          {
            error: "REASON_REQUIRED",
            message: "Reason is mandatory for additional same-day payment.",
            message_mr: "अतिरिक्त पेमेंटचे कारण देणे आवश्यक आहे.",
          },
          { status: 400 }
        );
      }
    }

    const { data: txn, error } = await admin.rpc("post_payment_transaction", {
      p_loan_id: parsed.loan_id,
      p_payment_date: parsed.payment_date,
      p_amount: parsed.amount,
      p_payment_mode: parsed.payment_mode,
      p_payment_channel: parsed.payment_channel,
      p_idempotency_key:
        parsed.idempotency_key ??
        `WEB-${parsed.loan_id}-${parsed.payment_date}-${Date.now()}`,
      p_is_additional_payment: parsed.is_additional_payment,
      p_additional_reason: parsed.additional_payment_reason ?? null,
      p_external_reference: parsed.external_reference ?? null,
      p_entered_by: actor.userId,
      p_approved_by: parsed.is_additional_payment && actor.profile.role === "ADMIN" ? actor.userId : null,
      p_notes: parsed.notes ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ transaction: txn }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

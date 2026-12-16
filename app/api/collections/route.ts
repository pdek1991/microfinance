import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST } from "@/lib/calculations/date";
import { markMissedSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const date = searchParams.get("date") || getTodayIST();
    const loanId = searchParams.get("loanId");
    const customerId = searchParams.get("customerId");

    let query = admin
      .from("collection_schedules")
      .select(
        "*, loans(id, loan_code, status, daily_installment, total_actual_received, remaining_contractual_repayment), customers(id, customer_code, full_name, mobile_number)"
      )
      .eq("scheduled_date", date)
      .order("created_at", { ascending: true });

    if (loanId) query = query.eq("loan_id", loanId);
    if (customerId) query = query.eq("customer_id", customerId);

    const { data, error } = await query;
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    return NextResponse.json({ date, schedules: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "STAFF"]);
    const body = await request.json().catch(() => ({}));
    const loanId = typeof body.loan_id === "string" ? body.loan_id : null;

    const admin = createAdminClient();
    const { data: insertedCount, error } = await admin.rpc("generate_daily_schedules", {
      p_loan_id: loanId,
      p_actor_id: actor.userId,
    });

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    return NextResponse.json({
      generatedRows: insertedCount ?? 0,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "STAFF"]);
    const body = await request.json();
    const parsed = markMissedSchema.parse(body);

    const admin = createAdminClient();
    const { data: sched } = await admin
      .from("collection_schedules")
      .select("*")
      .eq("id", parsed.schedule_id)
      .maybeSingle();

    if (!sched) throw new Error("SCHEDULE_NOT_FOUND: Schedule not found");

    if (Number(sched.actual_received_amount) > 0) {
      throw new Error("INVALID_ACTION: Cannot mark a paid/partially paid row as Missed");
    }

    const nextStatus = parsed.action === "MARK_MISSED" ? "MISSED" : "PENDING";
    const { data: updated, error } = await admin
      .from("collection_schedules")
      .update({
        status: nextStatus,
        notes: parsed.notes ?? sched.notes,
        marked_missed_by: nextStatus === "MISSED" ? actor.userId : null,
        marked_missed_at: nextStatus === "MISSED" ? new Date().toISOString() : null,
        updated_by: actor.userId,
      })
      .eq("id", sched.id)
      .select("*")
      .single();

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    await admin.from("audit_logs").insert({
      entity_type: "COLLECTION_SCHEDULE",
      entity_id: sched.id,
      action: parsed.action,
      field_name: "status",
      original_value: { status: sched.status },
      new_value: { status: nextStatus },
      reason: parsed.notes ?? (nextStatus === "MISSED" ? "Marked Missed / Not Received" : "Kept Pending"),
      customer_id: sched.customer_id,
      loan_id: sched.loan_id,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ schedule: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

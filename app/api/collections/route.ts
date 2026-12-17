import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDaysISO, getTodayIST } from "@/lib/calculations/date";
import { markMissedSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const todayIST = getTodayIST();
    const date = searchParams.get("date") || todayIST;
    const loanId = searchParams.get("loanId");
    const customerId = searchParams.get("customerId");

    // Ensure daily schedules are generated for all ACTIVE loans covering this date
    await admin.rpc("generate_daily_schedules", {
      p_loan_id: loanId ?? null,
      p_actor_id: null,
    });

    let query = admin
      .from("collection_schedules")
      .select(
        "*, loans(id, loan_code, term_number, plan_name_snapshot, status, daily_installment, duration_days, start_date, expected_end_date, total_contractual_repayment, total_actual_received, remaining_contractual_repayment), customers(id, customer_code, full_name, mobile_number)"
      )
      .eq("scheduled_date", date)
      .order("created_at", { ascending: true });

    if (loanId) query = query.eq("loan_id", loanId);
    if (customerId) query = query.eq("customer_id", customerId);

    const [schedRes, approvalRes, activeLoansRes] = await Promise.all([
      query,
      admin
        .from("daily_collection_approvals")
        .select("*")
        .eq("collection_date", date)
        .maybeSingle(),
      admin
        .from("loans")
        .select(
          "id, loan_code, term_number, plan_name_snapshot, daily_installment, remaining_contractual_repayment, start_date, expected_end_date, status, customers(id, customer_code, full_name)"
        )
        .eq("status", "ACTIVE")
        .order("created_at", { ascending: false }),
    ]);

    if (schedRes.error) throw new Error(`DATABASE_ERROR: ${schedRes.error.message}`);

    const schedules = schedRes.data ?? [];

    // Also compute recent unapproved dates (up to todayIST)
    const lookbackStart = addDaysISO(todayIST, -30);
    const [{ data: recentScheds }, { data: approvals }] = await Promise.all([
      admin
        .from("collection_schedules")
        .select("scheduled_date, status, expected_amount, actual_received_amount, loans!inner(status)")
        .gte("scheduled_date", lookbackStart)
        .lte("scheduled_date", todayIST)
        .eq("loans.status", "ACTIVE")
        .neq("status", "CANCELLED"),
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status")
        .gte("collection_date", lookbackStart)
        .lte("collection_date", todayIST),
    ]);

    const approvedSet = new Set(
      (approvals ?? []).filter((a) => a.status === "APPROVED").map((a) => a.collection_date)
    );

    const unapprovedMap = new Map<string, { date: string; activeCount: number; expectedTotal: number }>();
    for (const r of recentScheds ?? []) {
      if (approvedSet.has(r.scheduled_date)) continue;
      if (r.scheduled_date < todayIST && r.status !== "PENDING") continue;
      const cur = unapprovedMap.get(r.scheduled_date) ?? {
        date: r.scheduled_date,
        activeCount: 0,
        expectedTotal: 0,
      };
      cur.activeCount += 1;
      cur.expectedTotal += Number(r.expected_amount);
      unapprovedMap.set(r.scheduled_date, cur);
    }

    const unapprovedDates = Array.from(unapprovedMap.values()).sort((a, b) =>
      b.date.localeCompare(a.date)
    );

    return NextResponse.json({
      date,
      todayIST,
      schedules,
      approval: approvalRes.data ?? null,
      activeLoans: activeLoansRes.data ?? [],
      unapprovedDates,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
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
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = markMissedSchema.parse(body);

    const admin = createAdminClient();
    const { data: sched } = await admin
      .from("collection_schedules")
      .select("*")
      .eq("id", parsed.schedule_id)
      .maybeSingle();

    if (!sched) throw new Error("SCHEDULE_NOT_FOUND: Schedule not found");

    if (parsed.action === "MARK_MISSED") {
      const { data: updated, error } = await admin.rpc("upsert_daily_collection_entry", {
        p_loan_id: sched.loan_id,
        p_collection_date: sched.scheduled_date,
        p_amount: 0,
        p_payment_mode: "CASH",
        p_is_auto: false,
        p_notes: parsed.notes ?? "Marked Not Received (₹0)",
        p_actor_id: actor.userId,
      });
      if (error) throw new Error(error.message);
      return NextResponse.json({ schedule: updated });
    }

    const { data: updated, error } = await admin
      .from("collection_schedules")
      .update({
        status: "PENDING",
        notes: parsed.notes ?? sched.notes,
        marked_missed_by: null,
        marked_missed_at: null,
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
      new_value: { status: "PENDING" },
      reason: parsed.notes ?? "Kept Pending",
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

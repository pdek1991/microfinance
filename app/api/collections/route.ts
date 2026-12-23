import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDaysISO, getTodayIST } from "@/lib/calculations/date";
import { markMissedSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import {
  compareByLoanStartDateAsc,
  extractJoinedCustomer,
  extractJoinedLoan,
} from "@/lib/calculations/sort";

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

    const rawSchedules = await fetchAllRows(() => {
      let query = admin
        .from("collection_schedules")
        .select(
          "*, loans(id, loan_code, term_number, plan_name_snapshot, status, principal_amount, daily_installment, duration_days, start_date, expected_end_date, closed_date, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, created_at), customers(id, customer_code, full_name, mobile_number)"
        )
        .eq("scheduled_date", date)
        .neq("status", "CANCELLED")
        .order("created_at", { ascending: true });
      if (loanId) query = query.eq("loan_id", loanId);
      if (customerId) query = query.eq("customer_id", customerId);
      return query;
    });

    // Exclude overlapping post-closure rows from closed loans & dedupe by customer (preferring ACTIVE / latest term)
    const filteredScheds = rawSchedules.filter((s) => {
      const lObj = (Array.isArray(s.loans) ? s.loans[0] : s.loans) as {
        status?: string;
        closed_date?: string | null;
      } | null;
      if (
        lObj &&
        (lObj.status === "PRECLOSED" || lObj.status === "COMPLETED") &&
        lObj.closed_date &&
        date > lObj.closed_date
      ) {
        return false;
      }
      return true;
    });
    const dedupMap = new Map<string, (typeof filteredScheds)[number]>();
    for (const s of filteredScheds) {
      const prev = dedupMap.get(s.customer_id);
      if (!prev) {
        dedupMap.set(s.customer_id, s);
        continue;
      }
      const prevL = (Array.isArray(prev.loans) ? prev.loans[0] : prev.loans) as { status?: string; term_number?: number } | null;
      const curL = (Array.isArray(s.loans) ? s.loans[0] : s.loans) as { status?: string; term_number?: number } | null;
      if (
        (curL?.status === "ACTIVE" && prevL?.status !== "ACTIVE") ||
        (Number(curL?.term_number ?? 1) > Number(prevL?.term_number ?? 1) && !(prevL?.status === "ACTIVE" && curL?.status !== "ACTIVE"))
      ) {
        dedupMap.set(s.customer_id, s);
      }
    }
    const schedules = Array.from(dedupMap.values());

    const [approvalRes, activeLoans] = await Promise.all([
      admin
        .from("daily_collection_approvals")
        .select("*")
        .eq("collection_date", date)
        .maybeSingle(),
      fetchAllRows(() =>
        admin
          .from("loans")
          .select(
            "id, loan_code, term_number, plan_name_snapshot, daily_installment, remaining_contractual_repayment, start_date, expected_end_date, status, created_at, customers(id, customer_code, full_name)"
          )
          .eq("status", "ACTIVE")
          .order("start_date", { ascending: true })
          .order("created_at", { ascending: true })
      ),
    ]);

    const enrichedSchedules = schedules
      .map((s) => {
        const lObj = extractJoinedLoan(s.loans);
        return {
          ...s,
          reconciliation: lObj ? calculateLoanReconciliation(lObj, todayIST) : null,
        };
      })
      .sort((a, b) => {
        const loanA = extractJoinedLoan(a.loans);
        const loanB = extractJoinedLoan(b.loans);
        const custA = extractJoinedCustomer(a.customers);
        const custB = extractJoinedCustomer(b.customers);
        return compareByLoanStartDateAsc(
          {
            start_date: loanA?.start_date,
            created_at: loanA?.created_at,
            loan_code: loanA?.loan_code,
            customer_code: custA?.customer_code,
            full_name: custA?.full_name,
            id: a.id,
          },
          {
            start_date: loanB?.start_date,
            created_at: loanB?.created_at,
            loan_code: loanB?.loan_code,
            customer_code: custB?.customer_code,
            full_name: custB?.full_name,
            id: b.id,
          }
        );
      });

    activeLoans.sort((a, b) => {
      const custA = extractJoinedCustomer(a.customers);
      const custB = extractJoinedCustomer(b.customers);
      return compareByLoanStartDateAsc(
        {
          start_date: a.start_date,
          created_at: a.created_at,
          loan_code: a.loan_code,
          customer_code: custA?.customer_code,
          full_name: custA?.full_name,
          id: a.id,
        },
        {
          start_date: b.start_date,
          created_at: b.created_at,
          loan_code: b.loan_code,
          customer_code: custB?.customer_code,
          full_name: custB?.full_name,
          id: b.id,
        }
      );
    });

    // Compute recent unapproved dates (last 90 days up to todayIST, paginated)
    const lookbackStart = addDaysISO(todayIST, -90);
    const [recentScheds, approvalsRes] = await Promise.all([
      fetchAllRows<{
        scheduled_date: string;
        status: string;
        expected_amount: number;
        actual_received_amount: number;
      }>(() =>
        admin
          .from("collection_schedules")
          .select("id, scheduled_date, status, expected_amount, actual_received_amount, loans!inner(status)")
          .gte("scheduled_date", lookbackStart)
          .lte("scheduled_date", todayIST)
          .eq("loans.status", "ACTIVE")
          .neq("status", "CANCELLED")
          .order("id", { ascending: true })
      ),
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status")
        .gte("collection_date", lookbackStart)
        .lte("collection_date", todayIST),
    ]);

    const approvedSet = new Set(
      (approvalsRes.data ?? [])
        .filter((a) => a.status === "APPROVED")
        .map((a) => a.collection_date)
    );

    const unapprovedMap = new Map<string, { date: string; activeCount: number; expectedTotal: number }>();
    for (const r of recentScheds) {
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
      schedules: enrichedSchedules,
      approval: approvalRes.data ?? null,
      activeLoans,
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

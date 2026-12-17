import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { getTodayIST } from "@/lib/calculations/date";

export interface BackfillResult {
  ranFirstTimeBackfill: boolean;
  paymentsInserted: number;
  loansClosed: number;
  datesAutoApproved: number;
}

/**
 * Closes any ACTIVE loan whose remaining balance is 0 OR whose expected_end_date < todayIST
 * (tenure days finished: 60/45/custom days completed).
 */
export async function syncTenureCompletions(
  admin: SupabaseClient,
  todayIST = getTodayIST(),
  actorId: string | null = null
): Promise<number> {
  const { data: activeLoans, error } = await admin
    .from("loans")
    .select("id, customer_id, loan_code, expected_end_date, remaining_contractual_repayment, duration_days, status")
    .eq("status", "ACTIVE");

  if (error || !activeLoans) return 0;

  let closedCount = 0;
  for (const loan of activeLoans) {
    const rem = Number(loan.remaining_contractual_repayment ?? 0);
    const tenureEnded = loan.expected_end_date < todayIST;
    if (rem <= 0 || tenureEnded) {
      const closedDate = loan.expected_end_date <= todayIST ? loan.expected_end_date : todayIST;
      const { error: updErr } = await admin
        .from("loans")
        .update({
          status: "COMPLETED",
          closed_date: closedDate,
          updated_by: actorId,
        })
        .eq("id", loan.id)
        .eq("status", "ACTIVE");

      if (!updErr) {
        closedCount += 1;
        await admin
          .from("collection_schedules")
          .update({ status: "CANCELLED", updated_by: actorId })
          .eq("loan_id", loan.id)
          .gt("scheduled_date", closedDate)
          .eq("status", "PENDING");

        await admin.from("audit_logs").insert({
          entity_type: "LOAN",
          entity_id: loan.id,
          action: "LOAN_AUTO_COMPLETED",
          new_value: { status: "COMPLETED", closed_date: closedDate, remaining: rem },
          reason:
            rem <= 0
              ? "Loan fully recovered (amount completed)"
              : `Loan tenure completed (${loan.duration_days} days finished)`,
          customer_id: loan.customer_id,
          loan_id: loan.id,
          actor_profile_id: actorId,
        });
      }
    }
  }
  return closedCount;
}

/**
 * Marks all PENDING schedule rows from loan start_date up to todayIST as PAID
 * for a newly created loan (unless historical_received was explicitly provided).
 */
export async function markNewLoanPaidFromStart(
  admin: SupabaseClient,
  loanId: string,
  actorId: string | null = null,
  todayIST = getTodayIST()
): Promise<{ paymentsInserted: number; closed: boolean }> {
  const { data: loan } = await admin
    .from("loans")
    .select("*")
    .eq("id", loanId)
    .maybeSingle();

  if (!loan || loan.status === "CANCELLED" || loan.start_date > todayIST) {
    return { paymentsInserted: 0, closed: false };
  }

  const { data: schedules } = await admin
    .from("collection_schedules")
    .select("*")
    .eq("loan_id", loanId)
    .lte("scheduled_date", todayIST)
    .eq("status", "PENDING")
    .order("day_number", { ascending: true });

  let paymentsInserted = 0;
  for (const sched of schedules ?? []) {
    if (Number(sched.actual_received_amount) > 0 || Number(sched.expected_amount) <= 0) continue;

    const { error } = await admin.from("payment_transactions").upsert(
      {
        customer_id: loan.customer_id,
        loan_id: loan.id,
        schedule_id: sched.id,
        payment_date: sched.scheduled_date,
        amount: Number(sched.expected_amount),
        payment_mode: "CASH",
        payment_channel: "AUTO_DAILY",
        idempotency_key: `STARTPAY-${loan.id}-${sched.day_number}`,
        status: "COMMITTED",
        entered_by: actorId,
        approved_by: actorId,
        notes: "Auto-marked paid from loan start date",
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true }
    );

    if (!error) paymentsInserted += 1;
  }

  if (paymentsInserted > 0) {
    await admin.rpc("recalculate_loan_balances", { p_loan_id: loan.id });
    // Refresh any existing APPROVED daily_collection_approvals for those dates (never removing approved dates)
    const touchedDates = Array.from(
      new Set((schedules ?? []).map((s) => s.scheduled_date))
    );
    for (const d of touchedDates) {
      const { data: existingApp } = await admin
        .from("daily_collection_approvals")
        .select("id, status")
        .eq("collection_date", d)
        .eq("status", "APPROVED")
        .maybeSingle();

      if (existingApp) {
        await refreshApprovalTotalsForDate(admin, d, actorId);
      }
    }
  }

  const closedCount = await syncTenureCompletions(admin, todayIST, actorId);
  return { paymentsInserted, closed: closedCount > 0 };
}

/**
 * Recalculates and updates totals on daily_collection_approvals for a date
 * without removing or unapproving the date.
 */
export async function refreshApprovalTotalsForDate(
  admin: SupabaseClient,
  collectionDate: string,
  actorId: string | null = null
) {
  const dayScheds = await fetchAllRows<{
    expected_amount: number;
    actual_received_amount: number;
    status: string;
  }>(() =>
    admin
      .from("collection_schedules")
      .select("expected_amount, actual_received_amount, status")
      .eq("scheduled_date", collectionDate)
      .neq("status", "CANCELLED")
      .order("id", { ascending: true })
  );

  const totalExpected = dayScheds.reduce((a, s) => a + Number(s.expected_amount), 0);
  const totalCollected = dayScheds.reduce((a, s) => a + Number(s.actual_received_amount), 0);
  const totalCount = dayScheds.length;
  const receivedCount = dayScheds.filter((s) => Number(s.actual_received_amount) > 0).length;
  const notReceivedCount = dayScheds.filter(
    (s) => s.status === "MISSED" || Number(s.actual_received_amount) === 0
  ).length;

  await admin.from("daily_collection_approvals").upsert(
    {
      collection_date: collectionDate,
      status: "APPROVED",
      total_expected: totalExpected,
      total_collected: totalCollected,
      total_loans_count: totalCount,
      received_count: receivedCount,
      not_received_count: notReceivedCount,
      approved_by: actorId,
      approved_at: new Date().toISOString(),
    },
    { onConflict: "collection_date" }
  );
}

/**
 * Marks all PENDING schedules <= upToDate as PAID (preserving existing PAID, PARTIAL, MISSED, REVERSED, CANCELLED).
 * Optionally auto-approves dates <= upToDate that do not yet have an APPROVED row (first run only).
 * NEVER removes or downgrades any existing APPROVED dates.
 */
export async function runPaymentsBackfill(
  admin: SupabaseClient,
  options: {
    upToDate?: string;
    autoApproveDates?: boolean;
    actorId?: string | null;
  } = {}
): Promise<Omit<BackfillResult, "ranFirstTimeBackfill">> {
  const upToDate = options.upToDate ?? getTodayIST();
  const actorId = options.actorId ?? null;

  await admin.rpc("generate_daily_schedules", {
    p_loan_id: null,
    p_actor_id: actorId,
  });

  const pendingScheds = await fetchAllRows<{
    id: string;
    loan_id: string;
    customer_id: string;
    day_number: number;
    scheduled_date: string;
    expected_amount: number;
    actual_received_amount: number;
    status: string;
  }>(() =>
    admin
      .from("collection_schedules")
      .select("id, loan_id, customer_id, day_number, scheduled_date, expected_amount, actual_received_amount, status")
      .lte("scheduled_date", upToDate)
      .eq("status", "PENDING")
      .order("scheduled_date", { ascending: true })
  );

  // Also ensure we do not create duplicates where a COMMITTED payment already exists for that date
  const existingTxns = await fetchAllRows<{
    loan_id: string;
    payment_date: string;
  }>(() =>
    admin
      .from("payment_transactions")
      .select("loan_id, payment_date")
      .lte("payment_date", upToDate)
      .eq("status", "COMMITTED")
      .order("id", { ascending: true })
  );

  const existingPair = new Set(existingTxns.map((t) => `${t.loan_id}:${t.payment_date}`));
  const touchedLoanIds = new Set<string>();
  const touchedDates = new Set<string>();

  const toInsert: Array<{
    customer_id: string;
    loan_id: string;
    schedule_id: string;
    payment_date: string;
    amount: number;
    payment_mode: string;
    payment_channel: string;
    idempotency_key: string;
    status: string;
    entered_by: string | null;
    approved_by: string | null;
    notes: string;
  }> = [];

  for (const s of pendingScheds) {
    if (Number(s.actual_received_amount) > 0 || Number(s.expected_amount) <= 0) continue;
    const pairKey = `${s.loan_id}:${s.scheduled_date}`;
    if (existingPair.has(pairKey)) continue;
    existingPair.add(pairKey);

    toInsert.push({
      customer_id: s.customer_id,
      loan_id: s.loan_id,
      schedule_id: s.id,
      payment_date: s.scheduled_date,
      amount: Number(s.expected_amount),
      payment_mode: "CASH",
      payment_channel: "AUTO_DAILY",
      idempotency_key: `BACKFILL-${s.loan_id}-${s.scheduled_date}`,
      status: "COMMITTED",
      entered_by: actorId,
      approved_by: actorId,
      notes: "Auto-marked paid from loan start date",
    });
    touchedLoanIds.add(s.loan_id);
    touchedDates.add(s.scheduled_date);
  }

  let paymentsInserted = 0;
  for (let i = 0; i < toInsert.length; i += 200) {
    const chunk = toInsert.slice(i, i + 200);
    const { error } = await admin
      .from("payment_transactions")
      .upsert(chunk, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (!error) {
      paymentsInserted += chunk.length;
    }
  }

  for (const loanId of touchedLoanIds) {
    await admin.rpc("recalculate_loan_balances", { p_loan_id: loanId });
  }

  const loansClosed = await syncTenureCompletions(admin, upToDate, actorId);

  let datesAutoApproved = 0;
  if (options.autoApproveDates) {
    const allPastScheds = await fetchAllRows<{ scheduled_date: string }>(() =>
      admin
        .from("collection_schedules")
        .select("scheduled_date")
        .lte("scheduled_date", upToDate)
        .neq("status", "CANCELLED")
        .order("scheduled_date", { ascending: true })
    );
    const allDates = Array.from(new Set(allPastScheds.map((s) => s.scheduled_date))).sort();

    const { data: existingApprovals } = await admin
      .from("daily_collection_approvals")
      .select("collection_date, status")
      .lte("collection_date", upToDate);

    const alreadyApproved = new Set(
      (existingApprovals ?? [])
        .filter((a) => a.status === "APPROVED")
        .map((a) => a.collection_date)
    );

    for (const d of allDates) {
      if (!alreadyApproved.has(d)) {
        await refreshApprovalTotalsForDate(admin, d, actorId);
        datesAutoApproved += 1;
      } else if (touchedDates.has(d)) {
        await refreshApprovalTotalsForDate(admin, d, actorId);
      }
    }
  } else {
    // Only refresh totals for dates that ALREADY have APPROVED status if new payments were backfilled onto them
    for (const d of touchedDates) {
      const { data: existingApp } = await admin
        .from("daily_collection_approvals")
        .select("id, status")
        .eq("collection_date", d)
        .eq("status", "APPROVED")
        .maybeSingle();
      if (existingApp) {
        await refreshApprovalTotalsForDate(admin, d, actorId);
      }
    }
  }

  return {
    paymentsInserted,
    loansClosed,
    datesAutoApproved,
  };
}

/**
 * Ensures the initial first-run backfill & auto-approval executes exactly once.
 * Subsequent invocations only close any loans whose tenure finished or balance hit 0,
 * leaving daily approvals strictly manual.
 */
export async function ensureFirstRunBackfill(
  admin: SupabaseClient,
  actorId: string | null = null
): Promise<BackfillResult> {
  const todayIST = getTodayIST();

  const { data: marker } = await admin
    .from("audit_logs")
    .select("id")
    .eq("entity_type", "SYSTEM")
    .eq("action", "INITIAL_BACKFILL_COMPLETED")
    .limit(1)
    .maybeSingle();

  if (marker) {
    const loansClosed = await syncTenureCompletions(admin, todayIST, actorId);
    return {
      ranFirstTimeBackfill: false,
      paymentsInserted: 0,
      loansClosed,
      datesAutoApproved: 0,
    };
  }

  const res = await runPaymentsBackfill(admin, {
    upToDate: todayIST,
    autoApproveDates: true,
    actorId,
  });

  await admin.from("audit_logs").insert({
    entity_type: "SYSTEM",
    action: "INITIAL_BACKFILL_COMPLETED",
    new_value: {
      up_to_date: todayIST,
      payments_inserted: res.paymentsInserted,
      loans_closed: res.loansClosed,
      dates_auto_approved: res.datesAutoApproved,
    },
    reason: "First-run auto backfill from loan start dates and initial daily approvals",
    actor_profile_id: actorId,
  });

  return {
    ranFirstTimeBackfill: true,
    ...res,
  };
}

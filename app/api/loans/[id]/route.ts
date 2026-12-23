import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";
import { editLoanAndCustomerSchema } from "@/lib/validation/schemas";
import { addDaysISO, getTodayIST } from "@/lib/calculations/date";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { refreshApprovalTotalsForDate } from "@/lib/collections/backfill";
import {
  calculatePortfolioTotals,
  filterLatestLoansForCalculation,
  getLoanDisbursedDate,
} from "@/lib/calculations/user-edit-preview";
import { findMarathiCustomerMatches } from "@/lib/names/marathi-match";
import { compareByLoanStartDateAsc } from "@/lib/calculations/sort";

async function fetchPortfolioSnapshot(admin: ReturnType<typeof createAdminClient>) {
  const allLoans = await fetchAllRows<{
    id: string;
    customer_id: string;
    term_number: number;
    status: string;
    principal_amount: number;
    daily_installment: number;
    duration_days: number;
    total_contractual_repayment: number;
    total_actual_received: number;
    total_approved_adjustments: number;
    remaining_contractual_repayment: number;
    start_date: string;
    expected_end_date: string;
    closed_date: string | null;
    created_at: string;
  }>(() =>
    admin
      .from("loans")
      .select(
        "id, customer_id, term_number, status, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, start_date, expected_end_date, closed_date, created_at"
      )
      .order("id", { ascending: true })
  );
  const { supersededLoanIds } = filterLatestLoansForCalculation(allLoans);
  return {
    portfolioTotals: calculatePortfolioTotals(allLoans),
    supersededLoanIds: Array.from(supersededLoanIds),
  };
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuthenticatedActor();
    const { id } = await context.params;
    const admin = createAdminClient();
    const todayIST = getTodayIST();

    const { data: loan, error } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    if (!loan) throw new Error("LOAN_NOT_FOUND: Loan not found");

    const [
      schedulesRes,
      txnsRes,
      reversalsRes,
      closuresRes,
      adjustmentsRes,
      renewalsRes,
      customerLoansRes,
      snapshot,
    ] = await Promise.all([
      admin
        .from("collection_schedules")
        .select("*")
        .eq("loan_id", id)
        .order("day_number", { ascending: true }),
      admin
        .from("payment_transactions")
        .select("*")
        .eq("loan_id", id)
        .order("payment_date", { ascending: true })
        .order("created_at", { ascending: true }),
      admin
        .from("payment_reversals")
        .select("*")
        .eq("loan_id", id)
        .order("created_at", { ascending: false }),
      admin.from("loan_closures").select("*").eq("loan_id", id),
      admin
        .from("financial_adjustments")
        .select("*")
        .eq("loan_id", id)
        .order("created_at", { ascending: false }),
      admin
        .from("loan_renewals")
        .select("*")
        .or(`old_loan_id.eq.${id},new_loan_id.eq.${id}`),
      admin
        .from("loans")
        .select(
          "id, loan_code, term_number, plan_name_snapshot, principal_amount, daily_installment, duration_days, start_date, expected_end_date, closed_date, status, total_contractual_repayment, total_actual_received, remaining_contractual_repayment, created_at"
        )
        .eq("customer_id", loan.customer_id)
        .order("start_date", { ascending: true })
        .order("created_at", { ascending: true }),
      fetchPortfolioSnapshot(admin),
    ]);

    const txns = txnsRes.data ?? [];
    const committedPayments = txns
      .filter((t) => t.status === "COMMITTED")
      .map((t) => ({ payment_date: t.payment_date as string, amount: Number(t.amount) }));

    return NextResponse.json({
      loan: {
        ...loan,
        reconciliation: calculateLoanReconciliation(loan, todayIST),
      },
      schedules: schedulesRes.data ?? [],
      transactions: txns,
      committedPayments,
      reversals: reversalsRes.data ?? [],
      closures: closuresRes.data ?? [],
      adjustments: adjustmentsRes.data ?? [],
      renewals: renewalsRes.data ?? [],
      customerLoans: [...(customerLoansRes.data ?? [])].sort((a, b) =>
        compareByLoanStartDateAsc(
          {
            start_date: a.start_date,
            created_at: a.created_at,
            loan_code: a.loan_code,
            id: a.id,
          },
          {
            start_date: b.start_date,
            created_at: b.created_at,
            loan_code: b.loan_code,
            id: b.id,
          }
        )
      ),
      portfolioTotals: snapshot.portfolioTotals,
      supersededLoanIds: snapshot.supersededLoanIds,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = editLoanAndCustomerSchema.parse(body);

    const admin = createAdminClient();
    const todayIST = getTodayIST();

    const { data: existingLoan, error: fetchErr } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr) throw new Error(`DATABASE_ERROR: ${fetchErr.message}`);
    if (!existingLoan) throw new Error("LOAN_NOT_FOUND: Loan not found");

    const existingCust = Array.isArray(existingLoan.customers)
      ? existingLoan.customers[0]
      : existingLoan.customers;

    const nextStartDate = parsed.start_date ?? existingLoan.start_date;
    const dateChanged = nextStartDate !== existingLoan.start_date;
    const nextPrincipal = parsed.principal_amount ?? Number(existingLoan.principal_amount);
    const nextDuration = parsed.duration_days ?? Number(existingLoan.duration_days);
    const nextDaily = parsed.daily_installment ?? Number(existingLoan.daily_installment);
    const nextTotal =
      parsed.total_contractual_repayment ?? Number(existingLoan.total_contractual_repayment);
    const nextEndDate = addDaysISO(nextStartDate, nextDuration - 1);
    const dailyChanged = nextDaily !== Number(existingLoan.daily_installment);
    const syncPastPayments = Boolean(parsed.sync_past_payments_to_new_daily);

    // 1. Update ALL provided customer fields
    if (existingCust) {
      const custUpdates: Record<string, unknown> = {};
      if (parsed.customer_name !== undefined) {
        const nextName = parsed.customer_name.trim();
        if (nextName.toLowerCase() !== existingCust.full_name.trim().toLowerCase()) {
          const allOthers = await fetchAllRows<{ id: string; full_name: string; customer_code: string }>(() =>
            admin.from("customers").select("id, full_name, customer_code").neq("id", existingLoan.customer_id).order("id", { ascending: true })
          );
          const lookup = findMarathiCustomerMatches(nextName, allOthers, existingLoan.customer_id);
          const dup = lookup.exactMatch ?? lookup.highConfidenceMatch;

          if (dup) {
            throw new Error(`DUPLICATE_CUSTOMER_NAME: Customer "${dup.full_name}" (${dup.customer_code}) already exists.`);
          }
        }
        if (nextName !== existingCust.full_name) {
          custUpdates.full_name = nextName;
        }
      }
      if (parsed.mobile_number !== undefined && parsed.mobile_number !== (existingCust.mobile_number ?? "")) {
        custUpdates.mobile_number = parsed.mobile_number;
      }
      if (parsed.address !== undefined && parsed.address !== (existingCust.address ?? "")) {
        custUpdates.address = parsed.address;
      }
      if (parsed.reference_id !== undefined && parsed.reference_id !== existingCust.reference_id) {
        custUpdates.reference_id = parsed.reference_id;
      }
      if (parsed.customer_notes !== undefined && parsed.customer_notes !== existingCust.notes) {
        custUpdates.notes = parsed.customer_notes;
      }
      if (parsed.customer_status !== undefined && parsed.customer_status !== existingCust.status) {
        custUpdates.status = parsed.customer_status;
      }
      if (dateChanged) {
        // Keep registration_date synced with Loan Given Date (1 day before daily collection start)
        custUpdates.registration_date = getLoanDisbursedDate(nextStartDate);
      }

      if (Object.keys(custUpdates).length > 0) {
        custUpdates.updated_by = actor.userId;
        const { error: custErr } = await admin
          .from("customers")
          .update(custUpdates)
          .eq("id", existingLoan.customer_id);
        if (custErr) throw new Error(`DATABASE_ERROR: ${custErr.message}`);

        await admin.from("audit_logs").insert({
          entity_type: "CUSTOMER",
          entity_id: existingLoan.customer_id,
          action: "CUSTOMER_UPDATED",
          original_value: {
            full_name: existingCust.full_name,
            mobile_number: existingCust.mobile_number,
            address: existingCust.address,
            reference_id: existingCust.reference_id,
            notes: existingCust.notes,
            status: existingCust.status,
            registration_date: existingCust.registration_date,
          },
          new_value: custUpdates,
          reason: parsed.reason,
          customer_id: existingLoan.customer_id,
          loan_id: id,
          actor_profile_id: actor.userId,
          actor_role: actor.profile.role,
        });
      }
    }

    // 2. Track dates affected so already-APPROVED daily approvals stay accurate
    const touchedDates = new Set<string>();
    let reversedCount = 0;
    let addedPaymentsCount = 0;

    // 3. Handle start_date change OR explicit past-daily re-sync with immutable ledger reversals
    const shouldRebuildPayments =
      dateChanged || (syncPastPayments && dailyChanged);

    let preservedPaymentsByDate: Array<{ payment_date: string; amount: number; payment_mode: string; notes: string | null }> = [];

    if (shouldRebuildPayments) {
      const { data: committedTxns } = await admin
        .from("payment_transactions")
        .select("*")
        .eq("loan_id", id)
        .eq("status", "COMMITTED")
        .order("payment_date", { ascending: true });

      const txns = committedTxns ?? [];

      // If user opted NOT to auto-mark from new start date, preserve in-range valid payments
      if (dateChanged && parsed.mark_paid_from_start === false) {
        preservedPaymentsByDate = txns
          .filter((t) => t.payment_date >= nextStartDate && t.payment_date <= nextEndDate)
          .map((t) => ({
            payment_date: t.payment_date as string,
            amount: Number(t.amount),
            payment_mode: (t.payment_mode as string) || "CASH",
            notes: (t.notes as string | null) ?? null,
          }));
      }

      const reverseReason = dateChanged
        ? `Daily collection start date changed from ${existingLoan.start_date} to ${nextStartDate}`
        : `Daily installment changed from ${existingLoan.daily_installment} to ${nextDaily}`;

      for (const txn of txns) {
        touchedDates.add(txn.payment_date);
        const { error: revErr } = await admin.rpc("reverse_payment_transaction", {
          p_transaction_id: txn.id,
          p_reason: reverseReason,
          p_actor_id: actor.userId,
        });
        if (revErr) throw new Error(`DATABASE_ERROR: ${revErr.message}`);
        reversedCount += 1;
      }
    }

    // 4. Update loans table
    const { error: loanUpdErr } = await admin
      .from("loans")
      .update({
        start_date: nextStartDate,
        principal_amount: nextPrincipal,
        daily_installment: nextDaily,
        duration_days: nextDuration,
        total_contractual_repayment: nextTotal,
        expected_end_date: nextEndDate,
        notes: parsed.notes !== undefined ? parsed.notes : existingLoan.notes,
        is_overridden: true,
        updated_by: actor.userId,
      })
      .eq("id", id);

    if (loanUpdErr) throw new Error(`DATABASE_ERROR: ${loanUpdErr.message}`);

    // 5. Shift existing collection_schedules safely (2-pass avoids uq_schedule_loan_date collisions)
    const { data: existingScheds } = await admin
      .from("collection_schedules")
      .select("id, day_number, scheduled_date, status, actual_received_amount")
      .eq("loan_id", id)
      .order("day_number", { ascending: true });

    const schedRows = existingScheds ?? [];
    for (const s of schedRows) {
      touchedDates.add(s.scheduled_date);
    }

    if (dateChanged && schedRows.length > 0) {
      // Pass 1: move to far-future placeholder dates (+100 years)
      const sortedDesc = [...schedRows].sort((a, b) =>
        b.scheduled_date.localeCompare(a.scheduled_date)
      );
      for (const s of sortedDesc) {
        const tmpDate = addDaysISO(s.scheduled_date, 36500);
        const { error: tmpErr } = await admin
          .from("collection_schedules")
          .update({ scheduled_date: tmpDate })
          .eq("id", s.id);
        if (tmpErr) throw new Error(`DATABASE_ERROR: ${tmpErr.message}`);
      }

      // Pass 2: assign exact new scheduled_date & reset status for re-evaluation
      for (const s of schedRows) {
        const newDate = addDaysISO(nextStartDate, s.day_number - 1);
        touchedDates.add(newDate);
        const nextSchedStatus = s.day_number > nextDuration ? "CANCELLED" : "PENDING";
        const { error: setErr } = await admin
          .from("collection_schedules")
          .update({
            scheduled_date: newDate,
            expected_amount: nextDaily,
            status: nextSchedStatus,
            marked_missed_by: null,
            marked_missed_at: null,
            updated_by: actor.userId,
          })
          .eq("id", s.id);
        if (setErr) throw new Error(`DATABASE_ERROR: ${setErr.message}`);
      }
    } else {
      // No date shift: update expected_amount when daily changes & sync duration rows
      if (dailyChanged) {
        if (syncPastPayments) {
          await admin
            .from("collection_schedules")
            .update({ expected_amount: nextDaily, status: "PENDING", updated_by: actor.userId })
            .eq("loan_id", id)
            .lte("day_number", nextDuration)
            .neq("status", "CANCELLED");
        } else {
          await admin
            .from("collection_schedules")
            .update({ expected_amount: nextDaily, updated_by: actor.userId })
            .eq("loan_id", id)
            .eq("status", "PENDING")
            .eq("actual_received_amount", 0);
        }
      }

      if (nextDuration < Number(existingLoan.duration_days)) {
        await admin
          .from("collection_schedules")
          .update({ status: "CANCELLED", updated_by: actor.userId })
          .eq("loan_id", id)
          .gt("day_number", nextDuration)
          .eq("status", "PENDING")
          .eq("actual_received_amount", 0);
      } else if (nextDuration > Number(existingLoan.duration_days)) {
        // Restore previously cancelled days within new duration if any
        await admin
          .from("collection_schedules")
          .update({ status: "PENDING", expected_amount: nextDaily, updated_by: actor.userId })
          .eq("loan_id", id)
          .lte("day_number", nextDuration)
          .eq("status", "CANCELLED");
      }
    }

    // 6. Insert any missing schedule rows up to nextDuration
    const existingDayNums = new Set(schedRows.map((s) => s.day_number));
    const inserts = [];
    for (let d = 1; d <= nextDuration; d++) {
      if (!existingDayNums.has(d)) {
        const sd = addDaysISO(nextStartDate, d - 1);
        touchedDates.add(sd);
        inserts.push({
          loan_id: id,
          customer_id: existingLoan.customer_id,
          day_number: d,
          scheduled_date: sd,
          expected_amount: nextDaily,
          actual_received_amount: 0,
          running_contractual_balance: nextTotal,
          status: "PENDING",
          created_by: actor.userId,
          updated_by: actor.userId,
        });
      }
    }
    if (inserts.length > 0) {
      await admin
        .from("collection_schedules")
        .upsert(inserts, { onConflict: "loan_id,day_number", ignoreDuplicates: true });
    }

    // 7. Re-create committed payment rows when date changed or past daily sync requested
    if (shouldRebuildPayments) {
      const { data: freshScheds } = await admin
        .from("collection_schedules")
        .select("id, day_number, scheduled_date, expected_amount, status")
        .eq("loan_id", id)
        .lte("day_number", nextDuration)
        .order("day_number", { ascending: true });

      const stamp = Date.now();
      const toInsertTxns = [];

      if ((dateChanged && parsed.mark_paid_from_start !== false) || (!dateChanged && syncPastPayments)) {
        for (const s of freshScheds ?? []) {
          if (s.scheduled_date <= todayIST && Number(s.expected_amount) > 0) {
            touchedDates.add(s.scheduled_date);
            toInsertTxns.push({
              customer_id: existingLoan.customer_id,
              loan_id: id,
              schedule_id: s.id,
              payment_date: s.scheduled_date,
              amount: nextDaily,
              payment_mode: "CASH",
              payment_channel: "AUTO_DAILY",
              idempotency_key: `EDITSYNC-${id}-${s.day_number}-${stamp}`,
              status: "COMMITTED",
              entered_by: actor.userId,
              approved_by: actor.userId,
              notes: dateChanged
                ? `Auto-marked paid from updated daily collection start date (${nextStartDate})`
                : `Synced to updated daily installment (${nextDaily})`,
            });
          }
        }
      } else if (preservedPaymentsByDate.length > 0) {
        const schedByDate = new Map((freshScheds ?? []).map((s) => [s.scheduled_date, s]));
        let idx = 0;
        for (const p of preservedPaymentsByDate) {
          idx += 1;
          const matchingSched = schedByDate.get(p.payment_date);
          touchedDates.add(p.payment_date);
          toInsertTxns.push({
            customer_id: existingLoan.customer_id,
            loan_id: id,
            schedule_id: matchingSched?.id ?? null,
            payment_date: p.payment_date,
            amount: p.amount,
            payment_mode: p.payment_mode,
            payment_channel: "HISTORICAL_CORRECTION",
            is_additional_payment: true,
            additional_payment_reason: "Preserved valid payment after daily collection start date edit",
            idempotency_key: `EDITKEEP-${id}-${p.payment_date}-${idx}-${stamp}`,
            status: "COMMITTED",
            entered_by: actor.userId,
            approved_by: actor.userId,
            notes: p.notes ?? "Preserved after date edit",
          });
        }
      }

      for (let i = 0; i < toInsertTxns.length; i += 200) {
        const chunk = toInsertTxns.slice(i, i + 200);
        const { error: insErr } = await admin.from("payment_transactions").insert(chunk);
        if (insErr) throw new Error(`DATABASE_ERROR: ${insErr.message}`);
        addedPaymentsCount += chunk.length;
      }
    }

    // 8. Recalculate loan balances & schedule running balances
    await admin.rpc("recalculate_loan_balances", { p_loan_id: id });

    const { data: updatedLoan } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .single();

    if (updatedLoan && (updatedLoan.status === "ACTIVE" || updatedLoan.status === "COMPLETED")) {
      const rem = Number(updatedLoan.remaining_contractual_repayment);
      if (rem <= 0 || nextEndDate < todayIST) {
        const closedDate = nextEndDate <= todayIST ? nextEndDate : todayIST;
        await admin
          .from("loans")
          .update({
            status: "COMPLETED",
            closed_date: closedDate,
            updated_by: actor.userId,
          })
          .eq("id", id);

        await admin
          .from("collection_schedules")
          .update({ status: "CANCELLED", updated_by: actor.userId })
          .eq("loan_id", id)
          .gt("scheduled_date", closedDate)
          .eq("status", "PENDING");
      } else if (rem > 0 && nextEndDate >= todayIST && updatedLoan.status === "COMPLETED") {
        const { data: otherActive } = await admin
          .from("loans")
          .select("id")
          .eq("customer_id", updatedLoan.customer_id)
          .eq("status", "ACTIVE")
          .neq("id", id)
          .maybeSingle();
        if (!otherActive) {
          await admin
            .from("loans")
            .update({ status: "ACTIVE", closed_date: null, updated_by: actor.userId })
            .eq("id", id);
        }
      }
    }

    // 9. Refresh totals on any already-APPROVED dates that were touched
    const sortedTouchedDates = Array.from(touchedDates).sort();
    for (const d of sortedTouchedDates) {
      const { data: existingApp } = await admin
        .from("daily_collection_approvals")
        .select("id")
        .eq("collection_date", d)
        .eq("status", "APPROVED")
        .maybeSingle();
      if (existingApp) {
        await refreshApprovalTotalsForDate(admin, d, actor.userId);
      }
    }

    const { data: finalLoan } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .single();

    await admin.from("audit_logs").insert({
      entity_type: "LOAN",
      entity_id: id,
      action: dateChanged ? "LOAN_DATE_AND_DETAILS_EDITED" : "LOAN_EDITED",
      original_value: {
        start_date: existingLoan.start_date,
        expected_end_date: existingLoan.expected_end_date,
        principal_amount: existingLoan.principal_amount,
        daily_installment: existingLoan.daily_installment,
        duration_days: existingLoan.duration_days,
        total_contractual_repayment: existingLoan.total_contractual_repayment,
        total_actual_received: existingLoan.total_actual_received,
        remaining_contractual_repayment: existingLoan.remaining_contractual_repayment,
        status: existingLoan.status,
      },
      new_value: {
        start_date: nextStartDate,
        expected_end_date: nextEndDate,
        principal_amount: nextPrincipal,
        daily_installment: nextDaily,
        duration_days: nextDuration,
        total_contractual_repayment: nextTotal,
        total_actual_received: finalLoan?.total_actual_received,
        remaining_contractual_repayment: finalLoan?.remaining_contractual_repayment,
        status: finalLoan?.status,
        mark_paid_from_start: parsed.mark_paid_from_start,
        reversed_payments_count: reversedCount,
        added_payments_count: addedPaymentsCount,
      },
      reason: parsed.reason,
      customer_id: existingLoan.customer_id,
      loan_id: id,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    const snapshot = await fetchPortfolioSnapshot(admin);

    return NextResponse.json({
      loan: finalLoan,
      reversedCount,
      addedPaymentsCount,
      portfolioTotals: snapshot.portfolioTotals,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

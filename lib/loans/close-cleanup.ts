import { createAdminClient } from "@/lib/supabase/admin";
import { refreshApprovalTotalsForDate } from "@/lib/collections/backfill";

export interface PreclosurePrepResult {
  reversedCount: number;
  reversedAmount: number;
  touchedDates: string[];
  freshRemaining: number;
}

/**
 * Refreshes approved daily collection totals for every touched date.
 */
export async function refreshApprovedTotalsForDates(
  admin: ReturnType<typeof createAdminClient>,
  dates: string[],
  actorId: string
): Promise<void> {
  const uniqueDates = Array.from(new Set(dates)).sort();
  for (const d of uniqueDates) {
    const { data: existingApp } = await admin
      .from("daily_collection_approvals")
      .select("id")
      .eq("collection_date", d)
      .eq("status", "APPROVED")
      .maybeSingle();
    if (existingApp) {
      await refreshApprovalTotalsForDate(admin, d, actorId);
    }
  }
}

/**
 * Runs BEFORE close_or_preclose_loan when preclosing a loan on closureDate (e.g., 20 Dec
 * while today is 22 Dec and Term #2 starts collecting on 21 Dec):
 *   1. Reverses any COMMITTED payments dated > closureDate.
 *   2. Cancels ALL collection_schedules dated > closureDate (not just PENDING).
 *   3. Recalculates loan balances so remaining_contractual_repayment reflects the TRUE
 *      full closure amount payable ON closureDate (including closureDate's installment).
 */
export async function prepareLoanForPreclosure(
  admin: ReturnType<typeof createAdminClient>,
  loanId: string,
  closureDate: string,
  actorId: string
): Promise<PreclosurePrepResult> {
  const touchedDates = new Set<string>([closureDate]);
  let reversedCount = 0;
  let reversedAmount = 0;

  // 1. Reverse any COMMITTED payments strictly after closureDate
  const { data: lateTxns } = await admin
    .from("payment_transactions")
    .select("id, payment_date, amount")
    .eq("loan_id", loanId)
    .eq("status", "COMMITTED")
    .gt("payment_date", closureDate);

  for (const t of lateTxns ?? []) {
    touchedDates.add(t.payment_date);
    await admin.rpc("reverse_payment_transaction", {
      p_transaction_id: t.id,
      p_reason: `Post-closure payment (${t.payment_date}) moved to closure settlement on ${closureDate}`,
      p_actor_id: actorId,
    });
    reversedCount += 1;
    reversedAmount += Number(t.amount ?? 0);
  }

  // 2. Cancel ALL schedules strictly after closureDate (prevents overlap with Term #2!)
  const { data: lateScheds } = await admin
    .from("collection_schedules")
    .select("id, scheduled_date")
    .eq("loan_id", loanId)
    .gt("scheduled_date", closureDate)
    .neq("status", "CANCELLED");

  for (const s of lateScheds ?? []) {
    touchedDates.add(s.scheduled_date);
  }
  if ((lateScheds ?? []).length > 0) {
    await admin
      .from("collection_schedules")
      .update({ status: "CANCELLED", updated_by: actorId })
      .eq("loan_id", loanId)
      .gt("scheduled_date", closureDate)
      .neq("status", "CANCELLED");
  }

  // 3. Recalculate loan balance AFTER reversing post-closure rows
  await admin.rpc("recalculate_loan_balances", { p_loan_id: loanId });

  const { data: refreshed } = await admin
    .from("loans")
    .select("remaining_contractual_repayment")
    .eq("id", loanId)
    .single();

  return {
    reversedCount,
    reversedAmount,
    touchedDates: Array.from(touchedDates).sort(),
    freshRemaining: Number(refreshed?.remaining_contractual_repayment ?? 0),
  };
}

/**
 * Cleans up any overlapping post-closure schedules & auto-daily payments dated > closureDate
 * and refreshes approved daily totals for every touched date.
 */
export async function cleanupPostClosureSchedulesAndPayments(
  admin: ReturnType<typeof createAdminClient>,
  loanId: string,
  closureDate: string,
  actorId: string
): Promise<string[]> {
  const prep = await prepareLoanForPreclosure(admin, loanId, closureDate, actorId);
  await refreshApprovedTotalsForDates(admin, prep.touchedDates, actorId);
  return prep.touchedDates;
}

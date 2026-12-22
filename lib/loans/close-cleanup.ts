import { createAdminClient } from "@/lib/supabase/admin";
import { refreshApprovalTotalsForDate } from "@/lib/collections/backfill";

/**
 * Cleans up any overlapping post-closure schedules & auto-daily payments dated > closureDate
 * so closing a loan on a previous date never leaves duplicate entries on later dates.
 */
export async function cleanupPostClosureSchedulesAndPayments(
  admin: ReturnType<typeof createAdminClient>,
  loanId: string,
  closureDate: string,
  actorId: string
): Promise<string[]> {
  const touchedDates = new Set<string>([closureDate]);

  // 1. Reverse any COMMITTED AUTO_DAILY / WEB payments on this closed loan dated > closureDate
  const { data: lateTxns } = await admin
    .from("payment_transactions")
    .select("id, payment_date, payment_channel")
    .eq("loan_id", loanId)
    .eq("status", "COMMITTED")
    .gt("payment_date", closureDate);

  for (const t of lateTxns ?? []) {
    touchedDates.add(t.payment_date);
    await admin.rpc("reverse_payment_transaction", {
      p_transaction_id: t.id,
      p_reason: `Post-closure payment (${t.payment_date}) reversed after loan closed on ${closureDate}`,
      p_actor_id: actorId,
    });
  }

  // 2. Cancel ALL schedules dated > closureDate (not just PENDING — prevents overlap with Term #2!)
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

  await admin.rpc("recalculate_loan_balances", { p_loan_id: loanId });

  const dates = Array.from(touchedDates).sort();
  for (const d of dates) {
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

  return dates;
}

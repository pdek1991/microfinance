import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { addDaysISO, getTodayIST } from "@/lib/calculations/date";
import { getLoanDisbursedDate, filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import { findMarathiCustomerMatches } from "@/lib/names/marathi-match";
import { PDF_SOURCE_ENTRIES } from "@/lib/reconciliation/pdf-source-data";
import { refreshApprovalTotalsForDate } from "@/lib/collections/backfill";
import { compareByLoanStartDateAsc } from "@/lib/calculations/sort";

const applySchema = z.object({
  confirmed: z.literal(true, {
    errorMap: () => ({ message: "Explicit confirmation is required before applying date corrections." }),
  }),
  reason: z.string().trim().max(500).optional().default("PDF date reconciliation (<= 1 day shift)"),
});

function diffCalendarDaysAbs(isoA: string, isoB: string): number {
  const [ay, am, ad] = isoA.split("-").map((n) => Number.parseInt(n, 10));
  const [by, bm, bd] = isoB.split("-").map((n) => Number.parseInt(n, 10));
  return Math.abs(Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86_400_000));
}

function diffCalendarDaysSigned(fromISO: string, toISO: string): number {
  const [ay, am, ad] = fromISO.split("-").map((n) => Number.parseInt(n, 10));
  const [by, bm, bd] = toISO.split("-").map((n) => Number.parseInt(n, 10));
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export type ReconciliationCategory =
  | "DATE_CORRECTION_ELIGIBLE"
  | "MANUAL_REVIEW_GT_1_DAY"
  | "MISSING_FROM_PDF"
  | "MISSING_FROM_DB"
  | "AMBIGUOUS_MATCH"
  | "ALREADY_CORRECT";

export interface ReconciliationPreviewRow {
  key: string;
  category: ReconciliationCategory;
  srLabel: string | null;
  customerName: string;
  pdfName: string | null;
  customerId: string | null;
  customerCode: string | null;
  loanId: string | null;
  loanCode: string | null;
  loanStatus: string | null;
  pdfDisbursedDate: string | null;
  existingDisbursedDate: string | null;
  dateDiffDays: number | null;
  existingCollectionStartDate: string | null;
  correctCollectionStartDate: string | null;
  existingEndDate: string | null;
  correctEndDate: string | null;
  durationDays: number | null;
  dailyInstallment: number | null;
  totalLoanAmount: number | null;
  totalRepaymentAmount: number | null;
  amountReceived: number | null;
  remainingAmount: number | null;
  unmappedPaymentsCount: number;
  unmappedPaymentsAmount: number;
  actionProposed: string;
  notes: string | null;
}

interface DbCustomer {
  id: string;
  customer_code: string;
  full_name: string;
  registration_date: string;
  status: string;
}

interface DbLoan {
  id: string;
  loan_code: string;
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
}

async function computeReconciliationReport(admin: ReturnType<typeof createAdminClient>) {
  const [customers, allLoans, allCommittedTxns] = await Promise.all([
    fetchAllRows<DbCustomer>(() =>
      admin
        .from("customers")
        .select("id, customer_code, full_name, registration_date, status")
        .order("customer_code", { ascending: true })
    ),
    fetchAllRows<DbLoan>(() =>
      admin
        .from("loans")
        .select(
          "id, loan_code, customer_id, term_number, status, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, start_date, expected_end_date, closed_date, created_at"
        )
        .neq("status", "CANCELLED")
        .order("term_number", { ascending: false })
    ),
    fetchAllRows<{ id: string; loan_id: string; payment_date: string; amount: number }>(() =>
      admin
        .from("payment_transactions")
        .select("id, loan_id, payment_date, amount")
        .eq("status", "COMMITTED")
        .order("id", { ascending: true })
    ),
  ]);

  const { activeCalculationLoans } = filterLatestLoansForCalculation(allLoans);
  const loanByCustomer = new Map<string, DbLoan>();
  for (const l of activeCalculationLoans) {
    loanByCustomer.set(l.customer_id, l);
  }

  const txnsByLoan = new Map<string, Array<{ id: string; payment_date: string; amount: number }>>();
  for (const t of allCommittedTxns) {
    const arr = txnsByLoan.get(t.loan_id) ?? [];
    arr.push(t);
    txnsByLoan.set(t.loan_id, arr);
  }

  const matchedCustomerIds = new Set<string>();
  const rows: ReconciliationPreviewRow[] = [];

  // Separate primary entries (68 original customers) and Page 4 renewal notes (6 Term #2 renewals)
  const primaryPdf = PDF_SOURCE_ENTRIES.filter((e) => !e.isTermRenewalNote);
  const renewalPdf = PDF_SOURCE_ENTRIES.filter((e) => e.isTermRenewalNote);

  for (const entry of primaryPdf) {
    const lookup = findMarathiCustomerMatches(entry.name, customers);
    const matchedCust = lookup.exactMatch ?? lookup.highConfidenceMatch;

    if (!matchedCust) {
      if (lookup.uncertainMatches.length > 0) {
        const candidate = lookup.uncertainMatches[0].customer;
        rows.push({
          key: `amb-${entry.srLabel}`,
          category: "AMBIGUOUS_MATCH",
          srLabel: entry.srLabel,
          customerName: candidate.full_name,
          pdfName: entry.name,
          customerId: candidate.id,
          customerCode: candidate.customer_code,
          loanId: loanByCustomer.get(candidate.id)?.id ?? null,
          loanCode: loanByCustomer.get(candidate.id)?.loan_code ?? null,
          loanStatus: loanByCustomer.get(candidate.id)?.status ?? null,
          pdfDisbursedDate: entry.pdfDisbursedDate,
          existingDisbursedDate: null,
          dateDiffDays: null,
          existingCollectionStartDate: null,
          correctCollectionStartDate: addDaysISO(entry.pdfDisbursedDate, 1),
          existingEndDate: null,
          correctEndDate: null,
          durationDays: entry.durationDays,
          dailyInstallment: entry.dailyInstallment,
          totalLoanAmount: entry.principalAmount,
          totalRepaymentAmount: entry.recoveryAmount,
          amountReceived: null,
          remainingAmount: null,
          unmappedPaymentsCount: 0,
          unmappedPaymentsAmount: 0,
          actionProposed: `Manual review: uncertain Marathi match (${lookup.uncertainMatches[0].score}%)`,
          notes: entry.pdfNote ?? null,
        });
      } else {
        rows.push({
          key: `miss-db-${entry.srLabel}`,
          category: "MISSING_FROM_DB",
          srLabel: entry.srLabel,
          customerName: entry.name,
          pdfName: entry.name,
          customerId: null,
          customerCode: null,
          loanId: null,
          loanCode: null,
          loanStatus: null,
          pdfDisbursedDate: entry.pdfDisbursedDate,
          existingDisbursedDate: null,
          dateDiffDays: null,
          existingCollectionStartDate: null,
          correctCollectionStartDate: addDaysISO(entry.pdfDisbursedDate, 1),
          existingEndDate: null,
          correctEndDate: addDaysISO(entry.pdfDisbursedDate, entry.durationDays),
          durationDays: entry.durationDays,
          dailyInstallment: entry.dailyInstallment,
          totalLoanAmount: entry.principalAmount,
          totalRepaymentAmount: entry.recoveryAmount,
          amountReceived: 0,
          remainingAmount: entry.recoveryAmount,
          unmappedPaymentsCount: 0,
          unmappedPaymentsAmount: 0,
          actionProposed: "Present in PDF but missing from DB — highlight only, do not auto-create",
          notes: entry.pdfNote ?? null,
        });
      }
      continue;
    }

    matchedCustomerIds.add(matchedCust.id);
    const loan = loanByCustomer.get(matchedCust.id);
    if (!loan) {
      rows.push({
        key: `no-loan-${entry.srLabel}`,
        category: "MISSING_FROM_DB",
        srLabel: entry.srLabel,
        customerName: matchedCust.full_name,
        pdfName: entry.name,
        customerId: matchedCust.id,
        customerCode: matchedCust.customer_code,
        loanId: null,
        loanCode: null,
        loanStatus: null,
        pdfDisbursedDate: entry.pdfDisbursedDate,
        existingDisbursedDate: matchedCust.registration_date,
        dateDiffDays: null,
        existingCollectionStartDate: null,
        correctCollectionStartDate: addDaysISO(entry.pdfDisbursedDate, 1),
        existingEndDate: null,
        correctEndDate: addDaysISO(entry.pdfDisbursedDate, entry.durationDays),
        durationDays: entry.durationDays,
        dailyInstallment: entry.dailyInstallment,
        totalLoanAmount: entry.principalAmount,
        totalRepaymentAmount: entry.recoveryAmount,
        amountReceived: 0,
        remainingAmount: entry.recoveryAmount,
        unmappedPaymentsCount: 0,
        unmappedPaymentsAmount: 0,
        actionProposed: "Customer exists without loan — create loan manually",
        notes: entry.pdfNote ?? null,
      });
      continue;
    }

    const existingDisbursedDate = getLoanDisbursedDate(loan.start_date);
    const correctCollectionStartDate = addDaysISO(entry.pdfDisbursedDate, 1);
    const correctEndDate = addDaysISO(correctCollectionStartDate, Number(loan.duration_days) - 1);
    const dateDiffAbs = diffCalendarDaysAbs(existingDisbursedDate, entry.pdfDisbursedDate);
    const dateDiffSigned = diffCalendarDaysSigned(existingDisbursedDate, entry.pdfDisbursedDate);

    // Check which genuine committed payments would fall outside the revised schedule window
    const loanTxns = txnsByLoan.get(loan.id) ?? [];
    const unmappedTxns = loanTxns.filter(
      (t) => t.payment_date < correctCollectionStartDate || t.payment_date > correctEndDate
    );
    const unmappedPaymentsAmount = unmappedTxns.reduce((a, t) => a + Number(t.amount), 0);

    let category: ReconciliationCategory;
    let actionProposed: string;

    if (dateDiffAbs === 0) {
      category = "ALREADY_CORRECT";
      actionProposed = "No action required — dates already match PDF";
    } else if (dateDiffAbs === 1) {
      category = "DATE_CORRECTION_ELIGIBLE";
      actionProposed = `Shift dates by ${dateDiffSigned > 0 ? `+${dateDiffSigned}` : dateDiffSigned} day (Given → ${entry.pdfDisbursedDate}, Collection Start → ${correctCollectionStartDate})`;
    } else {
      category = "MANUAL_REVIEW_GT_1_DAY";
      actionProposed = `EXCLUDED (> 1 day difference: ${dateDiffAbs} days) — handle manually via Pre-Closure / New Loan`;
    }

    rows.push({
      key: `loan-${loan.id}`,
      category,
      srLabel: entry.srLabel,
      customerName: matchedCust.full_name,
      pdfName: entry.name,
      customerId: matchedCust.id,
      customerCode: matchedCust.customer_code,
      loanId: loan.id,
      loanCode: loan.loan_code,
      loanStatus: loan.status,
      pdfDisbursedDate: entry.pdfDisbursedDate,
      existingDisbursedDate,
      dateDiffDays: dateDiffSigned,
      existingCollectionStartDate: loan.start_date,
      correctCollectionStartDate,
      existingEndDate: loan.expected_end_date,
      correctEndDate,
      durationDays: Number(loan.duration_days),
      dailyInstallment: Number(loan.daily_installment),
      totalLoanAmount: Number(loan.principal_amount),
      totalRepaymentAmount: Number(loan.total_contractual_repayment),
      amountReceived: Number(loan.total_actual_received),
      remainingAmount: Number(loan.remaining_contractual_repayment),
      unmappedPaymentsCount: unmappedTxns.length,
      unmappedPaymentsAmount,
      actionProposed,
      notes: entry.pdfNote ?? null,
    });
  }

  // Flag Page 4 #9–14 Term #2 renewal entries strictly as > 1 day manual review
  for (const rEntry of renewalPdf) {
    const lookup = findMarathiCustomerMatches(rEntry.name, customers);
    const matchedCust = lookup.exactMatch ?? lookup.highConfidenceMatch;
    if (!matchedCust) continue;
    const loan = loanByCustomer.get(matchedCust.id);
    if (!loan) continue;
    const existingDisbursedDate = getLoanDisbursedDate(loan.start_date);
    const dateDiffAbs = diffCalendarDaysAbs(existingDisbursedDate, rEntry.pdfDisbursedDate);
    if (dateDiffAbs === 0) continue; // Already renewed to Term #2!
    const correctCollectionStartDate = addDaysISO(rEntry.pdfDisbursedDate, 1);

    rows.push({
      key: `renewal-${rEntry.srLabel}`,
      category: "MANUAL_REVIEW_GT_1_DAY",
      srLabel: rEntry.srLabel,
      customerName: matchedCust.full_name,
      pdfName: rEntry.name,
      customerId: matchedCust.id,
      customerCode: matchedCust.customer_code,
      loanId: loan.id,
      loanCode: loan.loan_code,
      loanStatus: loan.status,
      pdfDisbursedDate: rEntry.pdfDisbursedDate,
      existingDisbursedDate,
      dateDiffDays: diffCalendarDaysSigned(existingDisbursedDate, rEntry.pdfDisbursedDate),
      existingCollectionStartDate: loan.start_date,
      correctCollectionStartDate,
      existingEndDate: loan.expected_end_date,
      correctEndDate: addDaysISO(correctCollectionStartDate, rEntry.durationDays - 1),
      durationDays: Number(loan.duration_days),
      dailyInstallment: Number(loan.daily_installment),
      totalLoanAmount: Number(loan.principal_amount),
      totalRepaymentAmount: Number(loan.total_contractual_repayment),
      amountReceived: Number(loan.total_actual_received),
      remainingAmount: Number(loan.remaining_contractual_repayment),
      unmappedPaymentsCount: 0,
      unmappedPaymentsAmount: 0,
      actionProposed: `PROTECTED (> 1 day: ${dateDiffAbs} days) — Term #2 renewal (PDF: ₹${rEntry.principalAmount}, ₹${rEntry.dailyInstallment}×${rEntry.durationDays}d). Handle manually via Pre-Closure.`,
      notes: rEntry.pdfNote ?? null,
    });
  }

  // Flag DB customers missing from PDF
  for (const cust of customers) {
    if (matchedCustomerIds.has(cust.id)) continue;
    const loan = loanByCustomer.get(cust.id);
    rows.push({
      key: `miss-pdf-${cust.id}`,
      category: "MISSING_FROM_PDF",
      srLabel: null,
      customerName: cust.full_name,
      pdfName: null,
      customerId: cust.id,
      customerCode: cust.customer_code,
      loanId: loan?.id ?? null,
      loanCode: loan?.loan_code ?? null,
      loanStatus: loan?.status ?? null,
      pdfDisbursedDate: null,
      existingDisbursedDate: loan ? getLoanDisbursedDate(loan.start_date) : cust.registration_date,
      dateDiffDays: null,
      existingCollectionStartDate: loan?.start_date ?? null,
      correctCollectionStartDate: null,
      existingEndDate: loan?.expected_end_date ?? null,
      correctEndDate: null,
      durationDays: loan ? Number(loan.duration_days) : null,
      dailyInstallment: loan ? Number(loan.daily_installment) : null,
      totalLoanAmount: loan ? Number(loan.principal_amount) : null,
      totalRepaymentAmount: loan ? Number(loan.total_contractual_repayment) : null,
      amountReceived: loan ? Number(loan.total_actual_received) : null,
      remainingAmount: loan ? Number(loan.remaining_contractual_repayment) : null,
      unmappedPaymentsCount: 0,
      unmappedPaymentsAmount: 0,
      actionProposed: "Missing from PDF — highlighted, do not modify",
      notes: null,
    });
  }

  rows.sort((a, b) =>
    compareByLoanStartDateAsc(
      {
        start_date: a.existingCollectionStartDate ?? a.correctCollectionStartDate,
        registration_date: a.existingDisbursedDate ?? a.pdfDisbursedDate,
        loan_code: a.loanCode,
        customer_code: a.customerCode,
        full_name: a.customerName,
        id: a.key,
      },
      {
        start_date: b.existingCollectionStartDate ?? b.correctCollectionStartDate,
        registration_date: b.existingDisbursedDate ?? b.pdfDisbursedDate,
        loan_code: b.loanCode,
        customer_code: b.customerCode,
        full_name: b.customerName,
        id: b.key,
      }
    )
  );

  const summary = {
    totalCustomersReviewed: customers.length,
    totalLoansReviewed: activeCalculationLoans.length,
    eligibleCount: rows.filter((r) => r.category === "DATE_CORRECTION_ELIGIBLE").length,
    manualReviewGt1DayCount: rows.filter((r) => r.category === "MANUAL_REVIEW_GT_1_DAY").length,
    missingFromPdfCount: rows.filter((r) => r.category === "MISSING_FROM_PDF").length,
    missingFromDbCount: rows.filter((r) => r.category === "MISSING_FROM_DB").length,
    ambiguousCount: rows.filter((r) => r.category === "AMBIGUOUS_MATCH").length,
    alreadyCorrectCount: rows.filter((r) => r.category === "ALREADY_CORRECT").length,
    totalUnmappedPayments: rows.reduce((a, r) => a + r.unmappedPaymentsCount, 0),
  };

  return { rows, summary };
}

export async function GET() {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const report = await computeReconciliationReport(admin);
    return NextResponse.json({
      todayIST: getTodayIST(),
      ...report,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = applySchema.parse(body);

    const admin = createAdminClient();
    const todayIST = getTodayIST();
    const batchId = `RECON-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const beforeReport = await computeReconciliationReport(admin);
    const eligibleRows = beforeReport.rows.filter(
      (r) =>
        r.category === "DATE_CORRECTION_ELIGIBLE" &&
        r.loanId &&
        r.customerId &&
        r.pdfDisbursedDate &&
        r.correctCollectionStartDate &&
        r.correctEndDate
    );

    const touchedDates = new Set<string>();
    let datesCorrected = 0;
    let recordsRecalculated = 0;
    let autoCompletedCount = 0;
    let auditEntriesGenerated = 0;
    const errors: Array<{ loanCode: string | null; error: string }> = [];

    for (const row of eligibleRows) {
      const loanId = row.loanId!;
      const customerId = row.customerId!;
      const newDisbursed = row.pdfDisbursedDate!;
      const newStartDate = row.correctCollectionStartDate!;
      const newEndDate = row.correctEndDate!;

      try {
        // 1. Fetch existing schedules & loan snapshot
        const [{ data: loanBefore }, { data: scheds }] = await Promise.all([
          admin.from("loans").select("*").eq("id", loanId).single(),
          admin
            .from("collection_schedules")
            .select("id, day_number, scheduled_date, status")
            .eq("loan_id", loanId)
            .order("day_number", { ascending: true }),
        ]);
        if (!loanBefore) continue;

        const schedRows = scheds ?? [];
        for (const s of schedRows) touchedDates.add(s.scheduled_date);

        // 2. Shift collection_schedules safely in 2 passes (zero unique-date collisions)
        if (schedRows.length > 0) {
          const desc = [...schedRows].sort((a, b) => b.scheduled_date.localeCompare(a.scheduled_date));
          for (const s of desc) {
            const { error: tmpErr } = await admin
              .from("collection_schedules")
              .update({ scheduled_date: addDaysISO(s.scheduled_date, 36500) })
              .eq("id", s.id);
            if (tmpErr) throw new Error(tmpErr.message);
          }

          for (const s of schedRows) {
            const targetDate = addDaysISO(newStartDate, s.day_number - 1);
            touchedDates.add(targetDate);
            const { error: setErr } = await admin
              .from("collection_schedules")
              .update({
                scheduled_date: targetDate,
                updated_by: actor.userId,
              })
              .eq("id", s.id);
            if (setErr) throw new Error(setErr.message);
          }
        }

        // 3. Reconcile genuine COMMITTED payment_transactions against the revised schedule window:
        //    - Reverse any pre-start payment (payment_date < newStartDate) via immutable reversal RPC
        //      so shifted loans NEVER retain an extra +1 day mismatch.
        //    - Re-link remaining in-range payments cleanly to their matching schedule_id.
        const { data: freshScheds } = await admin
          .from("collection_schedules")
          .select("id, scheduled_date, expected_amount")
          .eq("loan_id", loanId);
        const schedByDate = new Map((freshScheds ?? []).map((s) => [s.scheduled_date, s]));

        const { data: txns } = await admin
          .from("payment_transactions")
          .select("id, payment_date, schedule_id, amount, payment_channel")
          .eq("loan_id", loanId)
          .eq("status", "COMMITTED");

        let reversedPreStartCount = 0;
        for (const t of txns ?? []) {
          touchedDates.add(t.payment_date);
          if (t.payment_date < newStartDate) {
            const { error: revErr } = await admin.rpc("reverse_payment_transaction", {
              p_transaction_id: t.id,
              p_reason: `Pre-start payment (${t.payment_date}) reversed after collection start shifted to ${newStartDate} [${batchId}]`,
              p_actor_id: actor.userId,
            });
            if (revErr) throw new Error(revErr.message);
            reversedPreStartCount += 1;
            continue;
          }
          const matchedSched = schedByDate.get(t.payment_date);
          if (matchedSched && matchedSched.id !== t.schedule_id) {
            await admin
              .from("payment_transactions")
              .update({ schedule_id: matchedSched.id })
              .eq("id", t.id);
          }
        }

        // For a previously fully-completed loan whose final day shifted forward (still <= today),
        // post the final day payment so tenure completion stays 100% balanced.
        if (
          loanBefore.status === "COMPLETED" &&
          reversedPreStartCount > 0 &&
          newEndDate <= todayIST
        ) {
          const endSched = schedByDate.get(newEndDate);
          const hasEndTxn = (txns ?? []).some((t) => t.payment_date === newEndDate);
          if (endSched && !hasEndTxn) {
            await admin.from("payment_transactions").insert({
              customer_id: customerId,
              loan_id: loanId,
              schedule_id: endSched.id,
              payment_date: newEndDate,
              amount: Number(loanBefore.daily_installment),
              payment_mode: "CASH",
              payment_channel: "AUTO_DAILY",
              idempotency_key: `RECON-END-${loanId}-${newEndDate}`,
              status: "COMMITTED",
              entered_by: actor.userId,
              approved_by: actor.userId,
              notes: `Completed loan final-day payment aligned after date shift [${batchId}]`,
            });
            touchedDates.add(newEndDate);
          }
        }

        // 4. Update loans dates & customer registration_date
        const { error: updLoanErr } = await admin
          .from("loans")
          .update({
            start_date: newStartDate,
            expected_end_date: newEndDate,
            closed_date:
              loanBefore.status === "COMPLETED" && newEndDate <= todayIST
                ? newEndDate
                : loanBefore.closed_date,
            updated_by: actor.userId,
          })
          .eq("id", loanId);
        if (updLoanErr) throw new Error(updLoanErr.message);

        await admin
          .from("customers")
          .update({ registration_date: newDisbursed, updated_by: actor.userId })
          .eq("id", customerId);

        // 5. Recalculate loan balances & schedule running balances strictly from genuine payments
        await admin.rpc("recalculate_loan_balances", { p_loan_id: loanId });
        recordsRecalculated += 1;

        const { data: loanAfter } = await admin.from("loans").select("*").eq("id", loanId).single();

        // 6. Check existing automatic completion rule (only when genuinely completed)
        let autoCompleted = false;
        if (loanAfter && loanAfter.status === "ACTIVE") {
          const rem = Number(loanAfter.remaining_contractual_repayment);
          if (rem <= 0 || newEndDate < todayIST) {
            const closedDate = newEndDate <= todayIST ? newEndDate : todayIST;
            await admin
              .from("loans")
              .update({
                status: "COMPLETED",
                closed_date: closedDate,
                updated_by: actor.userId,
              })
              .eq("id", loanId);
            await admin
              .from("collection_schedules")
              .update({ status: "CANCELLED", updated_by: actor.userId })
              .eq("loan_id", loanId)
              .gt("scheduled_date", closedDate)
              .eq("status", "PENDING");

            autoCompleted = true;
            autoCompletedCount += 1;

            await admin.from("audit_logs").insert({
              entity_type: "LOAN",
              entity_id: loanId,
              action: "LOAN_AUTO_COMPLETED",
              original_value: { status: "ACTIVE", expected_end_date: loanBefore.expected_end_date },
              new_value: {
                batch_id: batchId,
                status: "COMPLETED",
                closed_date: closedDate,
                customer_code: row.customerCode,
                customer_name: row.customerName,
                loan_code: row.loanCode,
                remaining: rem,
              },
              reason: `Auto-completed after PDF date reconciliation (${batchId})`,
              customer_id: customerId,
              loan_id: loanId,
              actor_profile_id: actor.userId,
              actor_role: actor.profile.role,
            });
            auditEntriesGenerated += 1;
          }
        }

        // 7. Write detailed per-customer audit log entry (preserving full old -> new snapshot)
        await admin.from("audit_logs").insert({
          entity_type: "LOAN",
          entity_id: loanId,
          action: "PDF_DATE_RECONCILIATION",
          field_name: "start_date",
          original_value: {
            customer_code: row.customerCode,
            customer_name: row.customerName,
            loan_code: row.loanCode,
            disbursed_date: row.existingDisbursedDate,
            collection_start_date: loanBefore.start_date,
            expected_end_date: loanBefore.expected_end_date,
            total_contractual_repayment: loanBefore.total_contractual_repayment,
            total_actual_received: loanBefore.total_actual_received,
            remaining_contractual_repayment: loanBefore.remaining_contractual_repayment,
            status: loanBefore.status,
          },
          new_value: {
            batch_id: batchId,
            customer_code: row.customerCode,
            customer_name: row.customerName,
            loan_code: row.loanCode,
            disbursed_date: newDisbursed,
            collection_start_date: newStartDate,
            expected_end_date: newEndDate,
            total_contractual_repayment: loanAfter?.total_contractual_repayment,
            total_actual_received: loanAfter?.total_actual_received,
            remaining_contractual_repayment: loanAfter?.remaining_contractual_repayment,
            status: autoCompleted ? "COMPLETED" : loanAfter?.status,
            unmapped_payments_count: row.unmappedPaymentsCount,
            unmapped_payments_amount: row.unmappedPaymentsAmount,
          },
          reason: `${parsed.reason} [${batchId}]`,
          customer_id: customerId,
          loan_id: loanId,
          actor_profile_id: actor.userId,
          actor_role: actor.profile.role,
        });
        auditEntriesGenerated += 1;
        datesCorrected += 1;
      } catch (rowErr) {
        errors.push({
          loanCode: row.loanCode,
          error: rowErr instanceof Error ? rowErr.message : String(rowErr),
        });
      }
    }

    // 8. Refresh totals on all touched already-APPROVED daily collection dates
    for (const d of Array.from(touchedDates).sort()) {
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

    const afterReport = await computeReconciliationReport(admin);

    return NextResponse.json({
      batchId,
      finalReport: {
        totalCustomersReviewed: afterReport.summary.totalCustomersReviewed,
        totalLoansReviewed: afterReport.summary.totalLoansReviewed,
        totalDatesCorrected: datesCorrected,
        totalManualReviewGt1Day: afterReport.summary.manualReviewGt1DayCount,
        totalMissingFromPdf: afterReport.summary.missingFromPdfCount,
        totalMissingFromDb: afterReport.summary.missingFromDbCount,
        totalAmbiguousMatches: afterReport.summary.ambiguousCount,
        totalAutoCompleted: autoCompletedCount,
        totalRecordsRecalculated: recordsRecalculated,
        totalAuditEntriesGenerated: auditEntriesGenerated,
        totalUnmappedPayments: afterReport.summary.totalUnmappedPayments,
        remainingErrors: errors,
      },
      ...afterReport,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

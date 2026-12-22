import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { getTodayIST } from "@/lib/calculations/date";
import { parseBulkLoansCsv, type ParsedBulkRow } from "@/lib/bulk/csv-parser";
import { createLoanWithScheduleSafe } from "@/lib/loans/create-loan";
import { findMarathiCustomerMatches } from "@/lib/names/marathi-match";
import { getLoanDisbursedDate } from "@/lib/calculations/user-edit-preview";
import {
  prepareLoanForPreclosure,
  refreshApprovedTotalsForDates,
} from "@/lib/loans/close-cleanup";
import type { LoanPlan } from "@/types/database";

const previewSchema = z.object({
  action: z.literal("preview"),
  csvText: z.string().min(1, "CSV data is required"),
});

const commitSchema = z.object({
  action: z.literal("commit"),
  csvText: z.string().min(1, "CSV data is required"),
  markPaidFromStart: z.boolean().default(true),
  duplicateActions: z.record(z.enum(["skip", "close_and_renew"])).optional().default({}),
  closureDates: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().default({}),
  uncertainActions: z.record(z.enum(["use_existing", "create_new", "skip"])).optional().default({}),
});

const bulkRequestSchema = z.discriminatedUnion("action", [previewSchema, commitSchema]);

interface CustomerRecord {
  id: string;
  customer_code: string;
  full_name: string;
  status: string;
  loans: Array<{
    id: string;
    loan_code: string;
    term_number: number;
    status: string;
    start_date: string;
    expected_end_date: string;
    duration_days: number;
    daily_installment: number;
    principal_amount: number;
    total_contractual_repayment: number;
    total_actual_received: number;
    remaining_contractual_repayment: number;
  }>;
}

export interface EnrichedBulkPreviewRow extends ParsedBulkRow {
  classification: "NEW" | "EXISTING_CLOSED" | "DUPLICATE_ACTIVE" | "UNCERTAIN_MATCH" | "ERROR";
  matchConfidence: "EXACT" | "HIGH" | "UNCERTAIN" | "NONE";
  matchedExistingName: string | null;
  existingCustomerId: string | null;
  existingCustomerCode: string | null;
  nextTermNumber: number;
  existingActiveLoan: {
    id: string;
    loan_code: string;
    term_number: number;
    disbursed_date: string;
    start_date: string;
    expected_end_date: string;
    duration_days: number;
    daily_installment: number;
    principal_amount: number;
    total_contractual_repayment: number;
    total_actual_received: number;
    remaining_contractual_repayment: number;
  } | null;
  uncertainMatches: Array<{
    id: string;
    customer_code: string;
    full_name: string;
    score: number;
    hasActiveLoan: boolean;
  }>;
}

async function buildPreview(admin: ReturnType<typeof createAdminClient>, csvText: string) {
  const todayIST = getTodayIST();
  const [plansRes, customersData] = await Promise.all([
    admin.from("loan_plans").select("*").order("duration_days", { ascending: true }),
    fetchAllRows<CustomerRecord>(() =>
      admin
        .from("customers")
        .select(
          "id, customer_code, full_name, status, loans(id, loan_code, term_number, status, start_date, expected_end_date, duration_days, daily_installment, principal_amount, total_contractual_repayment, total_actual_received, remaining_contractual_repayment)"
        )
        .order("id", { ascending: true })
    ),
  ]);

  const plans = (plansRes.data ?? []) as LoanPlan[];
  const parsed = parseBulkLoansCsv(csvText, plans, todayIST);

  const enrichedRows: EnrichedBulkPreviewRow[] = parsed.rows.map((row) => {
    if (row.errors.length > 0) {
      return {
        ...row,
        classification: "ERROR",
        matchConfidence: "NONE",
        matchedExistingName: null,
        existingCustomerId: null,
        existingCustomerCode: null,
        nextTermNumber: 1,
        existingActiveLoan: null,
        uncertainMatches: [],
      };
    }

    const lookup = findMarathiCustomerMatches(row.name, customersData);
    const existing = lookup.exactMatch ?? lookup.highConfidenceMatch;

    if (!existing && lookup.uncertainMatches.length > 0) {
      return {
        ...row,
        classification: "UNCERTAIN_MATCH",
        matchConfidence: "UNCERTAIN",
        matchedExistingName: lookup.uncertainMatches[0].customer.full_name,
        existingCustomerId: lookup.uncertainMatches[0].customer.id,
        existingCustomerCode: lookup.uncertainMatches[0].customer.customer_code,
        nextTermNumber: 1,
        existingActiveLoan: null,
        uncertainMatches: lookup.uncertainMatches.map((m) => ({
          id: m.customer.id,
          customer_code: m.customer.customer_code,
          full_name: m.customer.full_name,
          score: m.score,
          hasActiveLoan: (m.customer.loans ?? []).some((l) => l.status === "ACTIVE"),
        })),
      };
    }

    if (!existing) {
      return {
        ...row,
        classification: "NEW",
        matchConfidence: "NONE",
        matchedExistingName: null,
        existingCustomerId: null,
        existingCustomerCode: null,
        nextTermNumber: 1,
        existingActiveLoan: null,
        uncertainMatches: [],
      };
    }

    const confidence = lookup.exactMatch ? "EXACT" : "HIGH";
    const existingLoans = existing.loans ?? [];
    const maxTerm = existingLoans.reduce((acc, l) => Math.max(acc, Number(l.term_number ?? 1)), 0);
    const activeLoan = existingLoans.find((l) => l.status === "ACTIVE") ?? null;

    if (activeLoan) {
      return {
        ...row,
        classification: "DUPLICATE_ACTIVE",
        matchConfidence: confidence,
        matchedExistingName: existing.full_name,
        existingCustomerId: existing.id,
        existingCustomerCode: existing.customer_code,
        nextTermNumber: maxTerm + 1,
        existingActiveLoan: {
          id: activeLoan.id,
          loan_code: activeLoan.loan_code,
          term_number: Number(activeLoan.term_number ?? 1),
          disbursed_date: getLoanDisbursedDate(activeLoan.start_date),
          start_date: activeLoan.start_date,
          expected_end_date: activeLoan.expected_end_date,
          duration_days: Number(activeLoan.duration_days),
          daily_installment: Number(activeLoan.daily_installment),
          principal_amount: Number(activeLoan.principal_amount),
          total_contractual_repayment: Number(activeLoan.total_contractual_repayment),
          total_actual_received: Number(activeLoan.total_actual_received),
          remaining_contractual_repayment: Number(activeLoan.remaining_contractual_repayment),
        },
        uncertainMatches: [],
      };
    }

    return {
      ...row,
      classification: "EXISTING_CLOSED",
      matchConfidence: confidence,
      matchedExistingName: existing.full_name,
      existingCustomerId: existing.id,
      existingCustomerCode: existing.customer_code,
      nextTermNumber: maxTerm + 1,
      existingActiveLoan: null,
      uncertainMatches: [],
    };
  });

  const summary = {
    totalRows: enrichedRows.length,
    newCount: enrichedRows.filter((r) => r.classification === "NEW").length,
    existingClosedCount: enrichedRows.filter((r) => r.classification === "EXISTING_CLOSED").length,
    duplicateActiveCount: enrichedRows.filter((r) => r.classification === "DUPLICATE_ACTIVE").length,
    uncertainCount: enrichedRows.filter((r) => r.classification === "UNCERTAIN_MATCH").length,
    errorCount: enrichedRows.filter((r) => r.classification === "ERROR").length,
    backDatedCount: enrichedRows.filter((r) => r.classification !== "ERROR" && r.isBackDated).length,
    hasBackDated: enrichedRows.some((r) => r.classification !== "ERROR" && r.isBackDated),
  };

  return {
    todayIST,
    headerError: parsed.headerError,
    hasErrors: Boolean(parsed.headerError) || summary.errorCount > 0,
    rows: enrichedRows,
    summary,
  };
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsedReq = bulkRequestSchema.parse(body);
    const admin = createAdminClient();

    const preview = await buildPreview(admin, parsedReq.csvText);

    if (parsedReq.action === "preview") {
      return NextResponse.json(preview);
    }

    if (preview.headerError || preview.summary.errorCount > 0) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: preview.headerError || `Fix ${preview.summary.errorCount} row error(s) before importing.`,
          message_mr: "कृपया इम्पोर्ट करण्यापूर्वी CSV मधील सर्व त्रुटी दुरुस्त करा.",
          preview,
        },
        { status: 400 }
      );
    }

    const batchId = `BULK-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const markPaid = parsedReq.markPaidFromStart;
    const duplicateActions = parsedReq.duplicateActions ?? {};
    const closureDates = parsedReq.closureDates ?? {};
    const uncertainActions = parsedReq.uncertainActions ?? {};

    const results: Array<{
      rowNumber: number;
      name: string;
      status: "CREATED_NEW" | "CREATED_EXISTING_CLOSED" | "RENEWED_TERM" | "SKIPPED_DUPLICATE" | "FAILED";
      loanCode: string | null;
      termNumber: number | null;
      closedPreviousLoanCode: string | null;
      closureDate: string | null;
      closureAmount: number | null;
      principalAmount: number;
      recoveryAmount: number;
      paidTillDate: number;
      pendingBalance: number;
      error: string | null;
    }> = [];

    let newCustomersCreated = 0;
    let existingClosedLoansCreated = 0;
    let renewedTermsCreated = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let totalDisbursed = 0;
    let totalRecovery = 0;
    let totalPaidTillDate = 0;
    let totalPending = 0;
    let auditEntriesGenerated = 0;

    for (const row of preview.rows) {
      try {
        // Resolve uncertain Marathi match explicitly chosen by user
        let effectiveClass = row.classification;
        let effectiveCustomerId = row.existingCustomerId;
        let effectiveCustomerCode = row.existingCustomerCode;
        let effectiveActiveLoan = row.existingActiveLoan;
        let effectiveNextTerm = row.nextTermNumber;

        if (row.classification === "UNCERTAIN_MATCH") {
          const uAction = uncertainActions[row.rowKey] ?? "skip";
          if (uAction === "skip") {
            skippedCount += 1;
            results.push({
              rowNumber: row.rowNumber,
              name: row.name,
              status: "SKIPPED_DUPLICATE",
              loanCode: null,
              termNumber: null,
              closedPreviousLoanCode: null,
              closureDate: null,
              closureAmount: null,
              principalAmount: row.loanAmount,
              recoveryAmount: row.recoveryAmount,
              paidTillDate: 0,
              pendingBalance: 0,
              error: "Uncertain Marathi match — skipped for manual confirmation",
            });
            continue;
          }
          if (uAction === "create_new") {
            effectiveClass = "NEW";
            effectiveCustomerId = null;
            effectiveCustomerCode = null;
            effectiveActiveLoan = null;
            effectiveNextTerm = 1;
          } else {
            // use_existing
            effectiveClass = row.uncertainMatches[0]?.hasActiveLoan ? "DUPLICATE_ACTIVE" : "EXISTING_CLOSED";
            if (effectiveCustomerId) {
              const { data: exLoans } = await admin
                .from("loans")
                .select("*")
                .eq("customer_id", effectiveCustomerId)
                .order("term_number", { ascending: false });
              const list = exLoans ?? [];
              effectiveNextTerm = list.reduce((a, l) => Math.max(a, Number(l.term_number ?? 1)), 0) + 1;
              const act = list.find((l) => l.status === "ACTIVE");
              if (act) {
                effectiveClass = "DUPLICATE_ACTIVE";
                effectiveActiveLoan = {
                  id: act.id,
                  loan_code: act.loan_code,
                  term_number: Number(act.term_number ?? 1),
                  disbursed_date: getLoanDisbursedDate(act.start_date),
                  start_date: act.start_date,
                  expected_end_date: act.expected_end_date,
                  duration_days: Number(act.duration_days),
                  daily_installment: Number(act.daily_installment),
                  principal_amount: Number(act.principal_amount),
                  total_contractual_repayment: Number(act.total_contractual_repayment),
                  total_actual_received: Number(act.total_actual_received),
                  remaining_contractual_repayment: Number(act.remaining_contractual_repayment),
                };
              }
            }
          }
        }

        if (effectiveClass === "DUPLICATE_ACTIVE") {
          const choice = duplicateActions[row.rowKey] ?? "skip";
          if (choice !== "close_and_renew" || !effectiveActiveLoan || !effectiveCustomerId) {
            skippedCount += 1;
            results.push({
              rowNumber: row.rowNumber,
              name: row.name,
              status: "SKIPPED_DUPLICATE",
              loanCode: null,
              termNumber: null,
              closedPreviousLoanCode: null,
              closureDate: null,
              closureAmount: null,
              principalAmount: row.loanAmount,
              recoveryAmount: row.recoveryAmount,
              paidTillDate: 0,
              pendingBalance: 0,
              error: null,
            });
            continue;
          }

          const oldLoan = effectiveActiveLoan;
          const requestedClosureDate = closureDates[row.rowKey] || row.loanStartDate || preview.todayIST;
          const closureDate =
            requestedClosureDate >= oldLoan.start_date
              ? requestedClosureDate
              : preview.todayIST >= oldLoan.start_date
              ? preview.todayIST
              : oldLoan.start_date;

          // Same-day renewal rule: old loan closes on Day X (including Day X installment + remaining),
          // new loan may be issued on Day X with daily collection starting on Day X + 1.
          if (row.dailyCollectionStartDate <= closureDate) {
            throw new Error(
              `OVERLAPPING_COLLECTION_DATE: New loan collection start (${row.dailyCollectionStartDate}) must be after previous loan closure date (${closureDate}).`
            );
          }

          // 1. FIRST reverse any post-closure auto-paid entries (> closureDate) & cancel schedules > closureDate
          //    so closureAmount equals the TRUE full closure settlement payable ON closureDate.
          const prep = await prepareLoanForPreclosure(
            admin,
            oldLoan.id,
            closureDate,
            actor.userId
          );

          // Full closure prepayment includes closure-date installment + remaining balance
          const closureAmount = prep.freshRemaining;

          const { error: closeErr } = await admin.rpc("close_or_preclose_loan", {
            p_loan_id: oldLoan.id,
            p_closure_type: "PRECLOSURE",
            p_closure_date: closureDate,
            p_settlement_amount: closureAmount,
            p_adjustment_amount: 0,
            p_adjustment_reason: null,
            p_payment_mode: "CASH",
            p_payment_reference: null,
            p_remarks:
              prep.reversedCount > 0
                ? `Preclosed via Bulk Process [${batchId}] on ${closureDate} — Full closure amount (moved ${prep.reversedCount} post-closure payment(s) of ₹${prep.reversedAmount} to closure date)`
                : `Preclosed via Bulk Process [${batchId}] on ${closureDate} — Full closure amount (including closure-date installment) received`,
            p_actor_id: actor.userId,
            p_idempotency_key: `BULK-CLOSE-${oldLoan.id}`,
          });
          if (closeErr) throw new Error(closeErr.message);

          await refreshApprovedTotalsForDates(admin, prep.touchedDates, actor.userId);

          // Per-customer audit record for pre-closure inside bulk batch
          await admin.from("audit_logs").insert({
            entity_type: "LOAN_CLOSURE",
            entity_id: oldLoan.id,
            action: "BULK_LOAN_PRECLOSED",
            original_value: {
              customer_code: effectiveCustomerCode,
              customer_name: row.matchedExistingName ?? row.name,
              loan_code: oldLoan.loan_code,
              term_number: oldLoan.term_number,
              disbursed_date: oldLoan.disbursed_date,
              collection_start_date: oldLoan.start_date,
              duration_days: oldLoan.duration_days,
              principal_amount: oldLoan.principal_amount,
              total_contractual_repayment: oldLoan.total_contractual_repayment,
              total_actual_received: oldLoan.total_actual_received,
              remaining_contractual_repayment: oldLoan.remaining_contractual_repayment,
              status: "ACTIVE",
            },
            new_value: {
              batch_id: batchId,
              customer_code: effectiveCustomerCode,
              customer_name: row.matchedExistingName ?? row.name,
              loan_code: oldLoan.loan_code,
              status: "PRECLOSED",
              closure_date: closureDate,
              closure_amount: closureAmount,
              total_actual_received: oldLoan.total_contractual_repayment,
              remaining_contractual_repayment: 0,
            },
            reason: `Bulk renewal pre-closure [${batchId}]`,
            customer_id: effectiveCustomerId,
            loan_id: oldLoan.id,
            actor_profile_id: actor.userId,
            actor_role: actor.profile.role,
          });
          auditEntriesGenerated += 1;

          // Create new Term #N loan
          const createdLoan = (await createLoanWithScheduleSafe(admin, {
            customerId: effectiveCustomerId,
            planId: row.matchedPlan?.id ?? null,
            planName: row.matchedPlan?.name ?? `${row.loanTenure} Days Plan`,
            principalAmount: row.loanAmount,
            dailyInstallment: row.perDayCollection,
            durationDays: row.loanTenure,
            totalRepayment: row.recoveryAmount,
            startDate: row.dailyCollectionStartDate,
            historicalReceived: 0,
            markPaidFromStart: markPaid,
            notes: row.notes || `Bulk imported Term #${effectiveNextTerm} [${batchId}]`,
            actorId: actor.userId,
          })) as Record<string, unknown>;

          const paid = Number(createdLoan.total_actual_received ?? 0);
          const pending = Number(createdLoan.remaining_contractual_repayment ?? 0);
          renewedTermsCreated += 1;
          totalDisbursed += row.loanAmount;
          totalRecovery += row.recoveryAmount;
          totalPaidTillDate += paid;
          totalPending += pending;

          // Separate detailed audit record for the new loan term
          await admin.from("audit_logs").insert({
            entity_type: "LOAN",
            entity_id: String(createdLoan.id ?? ""),
            action: "BULK_LOAN_RENEWED",
            original_value: {
              previous_loan_code: oldLoan.loan_code,
              previous_term_number: oldLoan.term_number,
            },
            new_value: {
              batch_id: batchId,
              customer_code: effectiveCustomerCode,
              customer_name: row.matchedExistingName ?? row.name,
              loan_code: createdLoan.loan_code,
              term_number: createdLoan.term_number,
              disbursed_date: row.loanStartDate,
              collection_start_date: row.dailyCollectionStartDate,
              expected_end_date: createdLoan.expected_end_date,
              principal_amount: row.loanAmount,
              daily_installment: row.perDayCollection,
              duration_days: row.loanTenure,
              total_contractual_repayment: row.recoveryAmount,
              total_actual_received: paid,
              remaining_contractual_repayment: pending,
              mark_paid_from_start: markPaid,
              status: createdLoan.status,
            },
            reason: `Bulk process Term #${createdLoan.term_number} created [${batchId}]`,
            customer_id: effectiveCustomerId,
            loan_id: String(createdLoan.id ?? "") || null,
            actor_profile_id: actor.userId,
            actor_role: actor.profile.role,
          });
          auditEntriesGenerated += 1;

          results.push({
            rowNumber: row.rowNumber,
            name: row.name,
            status: "RENEWED_TERM",
            loanCode: String(createdLoan.loan_code ?? ""),
            termNumber: Number(createdLoan.term_number ?? effectiveNextTerm),
            closedPreviousLoanCode: oldLoan.loan_code,
            closureDate,
            closureAmount,
            principalAmount: row.loanAmount,
            recoveryAmount: row.recoveryAmount,
            paidTillDate: paid,
            pendingBalance: pending,
            error: null,
          });
          continue;
        }

        if (effectiveClass === "EXISTING_CLOSED" && effectiveCustomerId) {
          const createdLoan = (await createLoanWithScheduleSafe(admin, {
            customerId: effectiveCustomerId,
            planId: row.matchedPlan?.id ?? null,
            planName: row.matchedPlan?.name ?? `${row.loanTenure} Days Plan`,
            principalAmount: row.loanAmount,
            dailyInstallment: row.perDayCollection,
            durationDays: row.loanTenure,
            totalRepayment: row.recoveryAmount,
            startDate: row.dailyCollectionStartDate,
            historicalReceived: 0,
            markPaidFromStart: markPaid,
            notes: row.notes || `Bulk imported Term #${effectiveNextTerm} [${batchId}]`,
            actorId: actor.userId,
          })) as Record<string, unknown>;

          const paid = Number(createdLoan.total_actual_received ?? 0);
          const pending = Number(createdLoan.remaining_contractual_repayment ?? 0);
          existingClosedLoansCreated += 1;
          totalDisbursed += row.loanAmount;
          totalRecovery += row.recoveryAmount;
          totalPaidTillDate += paid;
          totalPending += pending;

          await admin.from("audit_logs").insert({
            entity_type: "LOAN",
            entity_id: String(createdLoan.id ?? ""),
            action: "BULK_LOAN_CREATED",
            new_value: {
              batch_id: batchId,
              customer_code: effectiveCustomerCode,
              customer_name: row.matchedExistingName ?? row.name,
              loan_code: createdLoan.loan_code,
              term_number: createdLoan.term_number,
              disbursed_date: row.loanStartDate,
              collection_start_date: row.dailyCollectionStartDate,
              expected_end_date: createdLoan.expected_end_date,
              principal_amount: row.loanAmount,
              daily_installment: row.perDayCollection,
              duration_days: row.loanTenure,
              total_contractual_repayment: row.recoveryAmount,
              total_actual_received: paid,
              remaining_contractual_repayment: pending,
              mark_paid_from_start: markPaid,
              status: createdLoan.status,
            },
            reason: `Bulk process loan added for existing customer [${batchId}]`,
            customer_id: effectiveCustomerId,
            loan_id: String(createdLoan.id ?? "") || null,
            actor_profile_id: actor.userId,
            actor_role: actor.profile.role,
          });
          auditEntriesGenerated += 1;

          results.push({
            rowNumber: row.rowNumber,
            name: row.name,
            status: "CREATED_EXISTING_CLOSED",
            loanCode: String(createdLoan.loan_code ?? ""),
            termNumber: Number(createdLoan.term_number ?? effectiveNextTerm),
            closedPreviousLoanCode: null,
            closureDate: null,
            closureAmount: null,
            principalAmount: row.loanAmount,
            recoveryAmount: row.recoveryAmount,
            paidTillDate: paid,
            pendingBalance: pending,
            error: null,
          });
          continue;
        }

        // NEW customer + Term #1 loan (atomic rollback if loan creation fails)
        const { data: insertedCust, error: custErr } = await admin
          .from("customers")
          .insert({
            full_name: row.name.trim(),
            mobile_number: row.mobile ?? "",
            address: row.address ?? "",
            registration_date: row.loanStartDate,
            notes: row.notes || null,
            created_by: actor.userId,
            updated_by: actor.userId,
          })
          .select("*")
          .single();

        if (custErr || !insertedCust) {
          throw new Error(custErr?.message ?? "Failed to insert customer");
        }

        let createdLoan: Record<string, unknown>;
        try {
          createdLoan = (await createLoanWithScheduleSafe(admin, {
            customerId: insertedCust.id,
            planId: row.matchedPlan?.id ?? null,
            planName: row.matchedPlan?.name ?? `${row.loanTenure} Days Plan`,
            principalAmount: row.loanAmount,
            dailyInstallment: row.perDayCollection,
            durationDays: row.loanTenure,
            totalRepayment: row.recoveryAmount,
            startDate: row.dailyCollectionStartDate,
            historicalReceived: 0,
            markPaidFromStart: markPaid,
            notes: row.notes || `Bulk imported loan [${batchId}]`,
            actorId: actor.userId,
          })) as Record<string, unknown>;
        } catch (loanErr) {
          await admin.from("customers").delete().eq("id", insertedCust.id);
          throw loanErr;
        }

        const paid = Number(createdLoan.total_actual_received ?? 0);
        const pending = Number(createdLoan.remaining_contractual_repayment ?? 0);

        await admin.from("audit_logs").insert({
          entity_type: "CUSTOMER",
          entity_id: insertedCust.id,
          action: "BULK_CUSTOMER_CREATED",
          new_value: {
            batch_id: batchId,
            customer_code: insertedCust.customer_code,
            customer_name: insertedCust.full_name,
            loan_code: createdLoan.loan_code,
            term_number: createdLoan.term_number,
            disbursed_date: row.loanStartDate,
            collection_start_date: row.dailyCollectionStartDate,
            expected_end_date: createdLoan.expected_end_date,
            principal_amount: row.loanAmount,
            daily_installment: row.perDayCollection,
            duration_days: row.loanTenure,
            total_contractual_repayment: row.recoveryAmount,
            total_actual_received: paid,
            remaining_contractual_repayment: pending,
            mark_paid_from_start: markPaid,
            status: createdLoan.status,
          },
          reason: `Bulk CSV import new customer & loan [${batchId}]`,
          customer_id: insertedCust.id,
          loan_id: String(createdLoan.id ?? "") || null,
          actor_profile_id: actor.userId,
          actor_role: actor.profile.role,
        });
        auditEntriesGenerated += 1;

        newCustomersCreated += 1;
        totalDisbursed += row.loanAmount;
        totalRecovery += row.recoveryAmount;
        totalPaidTillDate += paid;
        totalPending += pending;

        results.push({
          rowNumber: row.rowNumber,
          name: row.name,
          status: "CREATED_NEW",
          loanCode: String(createdLoan.loan_code ?? ""),
          termNumber: Number(createdLoan.term_number ?? 1),
          closedPreviousLoanCode: null,
          closureDate: null,
          closureAmount: null,
          principalAmount: row.loanAmount,
          recoveryAmount: row.recoveryAmount,
          paidTillDate: paid,
          pendingBalance: pending,
          error: null,
        });
      } catch (rowErr) {
        failedCount += 1;
        results.push({
          rowNumber: row.rowNumber,
          name: row.name,
          status: "FAILED",
          loanCode: null,
          termNumber: null,
          closedPreviousLoanCode: null,
          closureDate: null,
          closureAmount: null,
          principalAmount: row.loanAmount,
          recoveryAmount: row.recoveryAmount,
          paidTillDate: 0,
          pendingBalance: 0,
          error: rowErr instanceof Error ? rowErr.message : String(rowErr),
        });
      }
    }

    const summary = {
      batchId,
      totalRows: preview.rows.length,
      succeededCount: newCustomersCreated + existingClosedLoansCreated + renewedTermsCreated,
      newCustomersCreated,
      existingClosedLoansCreated,
      renewedTermsCreated,
      skippedCount,
      failedCount,
      totalDisbursed,
      totalRecovery,
      totalPaidTillDate,
      totalPending,
      markPaidFromStart: markPaid,
      auditEntriesGenerated,
    };

    await admin.from("audit_logs").insert({
      entity_type: "SYSTEM",
      action: "BULK_PROCESS_COMPLETED",
      new_value: { batch_id: batchId, ...summary },
      reason: `Bulk CSV import [${batchId}]: ${summary.succeededCount} succeeded, ${summary.skippedCount} skipped, ${summary.failedCount} failed`,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ summary, results });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

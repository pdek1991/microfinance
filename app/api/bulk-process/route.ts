import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { getTodayIST } from "@/lib/calculations/date";
import { parseBulkLoansCsv, type ParsedBulkRow } from "@/lib/bulk/csv-parser";
import { createLoanWithScheduleSafe } from "@/lib/loans/create-loan";
import { refreshApprovalTotalsForDate } from "@/lib/collections/backfill";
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
    remaining_contractual_repayment: number;
    principal_amount: number;
  }>;
}

export interface EnrichedBulkPreviewRow extends ParsedBulkRow {
  classification: "NEW" | "EXISTING_CLOSED" | "DUPLICATE_ACTIVE" | "ERROR";
  existingCustomerId: string | null;
  existingCustomerCode: string | null;
  nextTermNumber: number;
  existingActiveLoan: {
    id: string;
    loan_code: string;
    term_number: number;
    start_date: string;
    remaining_contractual_repayment: number;
    principal_amount: number;
  } | null;
}

async function buildPreview(admin: ReturnType<typeof createAdminClient>, csvText: string) {
  const todayIST = getTodayIST();
  const [plansRes, customersData] = await Promise.all([
    admin.from("loan_plans").select("*").order("duration_days", { ascending: true }),
    fetchAllRows<CustomerRecord>(() =>
      admin
        .from("customers")
        .select(
          "id, customer_code, full_name, status, loans(id, loan_code, term_number, status, start_date, remaining_contractual_repayment, principal_amount)"
        )
        .order("id", { ascending: true })
    ),
  ]);

  const plans = (plansRes.data ?? []) as LoanPlan[];
  const parsed = parseBulkLoansCsv(csvText, plans, todayIST);

  const custByLowerName = new Map<string, CustomerRecord>();
  for (const c of customersData) {
    custByLowerName.set(c.full_name.trim().toLowerCase(), c);
  }

  const enrichedRows: EnrichedBulkPreviewRow[] = parsed.rows.map((row) => {
    if (row.errors.length > 0) {
      return {
        ...row,
        classification: "ERROR",
        existingCustomerId: null,
        existingCustomerCode: null,
        nextTermNumber: 1,
        existingActiveLoan: null,
      };
    }

    const existing = custByLowerName.get(row.name.trim().toLowerCase());
    if (!existing) {
      return {
        ...row,
        classification: "NEW",
        existingCustomerId: null,
        existingCustomerCode: null,
        nextTermNumber: 1,
        existingActiveLoan: null,
      };
    }

    const existingLoans = existing.loans ?? [];
    const maxTerm = existingLoans.reduce((acc, l) => Math.max(acc, Number(l.term_number ?? 1)), 0);
    const activeLoan = existingLoans.find((l) => l.status === "ACTIVE") ?? null;

    if (activeLoan) {
      return {
        ...row,
        classification: "DUPLICATE_ACTIVE",
        existingCustomerId: existing.id,
        existingCustomerCode: existing.customer_code,
        nextTermNumber: maxTerm + 1,
        existingActiveLoan: {
          id: activeLoan.id,
          loan_code: activeLoan.loan_code,
          term_number: Number(activeLoan.term_number ?? 1),
          start_date: activeLoan.start_date,
          remaining_contractual_repayment: Number(activeLoan.remaining_contractual_repayment),
          principal_amount: Number(activeLoan.principal_amount),
        },
      };
    }

    return {
      ...row,
      classification: "EXISTING_CLOSED",
      existingCustomerId: existing.id,
      existingCustomerCode: existing.customer_code,
      nextTermNumber: maxTerm + 1,
      existingActiveLoan: null,
    };
  });

  const summary = {
    totalRows: enrichedRows.length,
    newCount: enrichedRows.filter((r) => r.classification === "NEW").length,
    existingClosedCount: enrichedRows.filter((r) => r.classification === "EXISTING_CLOSED").length,
    duplicateActiveCount: enrichedRows.filter((r) => r.classification === "DUPLICATE_ACTIVE").length,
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
          message:
            preview.headerError ||
            `Fix ${preview.summary.errorCount} row error(s) before importing.`,
          message_mr:
            "कृपया इम्पोर्ट करण्यापूर्वी CSV मधील सर्व त्रुटी दुरुस्त करा.",
          preview,
        },
        { status: 400 }
      );
    }

    const markPaid = parsedReq.markPaidFromStart;
    const duplicateActions = parsedReq.duplicateActions ?? {};

    const results: Array<{
      rowNumber: number;
      name: string;
      status: "CREATED_NEW" | "CREATED_EXISTING_CLOSED" | "RENEWED_TERM" | "SKIPPED_DUPLICATE" | "FAILED";
      loanCode: string | null;
      termNumber: number | null;
      closedPreviousLoanCode: string | null;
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

    for (const row of preview.rows) {
      try {
        if (row.classification === "DUPLICATE_ACTIVE") {
          const choice = duplicateActions[row.rowKey] ?? "skip";
          if (choice !== "close_and_renew" || !row.existingActiveLoan || !row.existingCustomerId) {
            skippedCount += 1;
            results.push({
              rowNumber: row.rowNumber,
              name: row.name,
              status: "SKIPPED_DUPLICATE",
              loanCode: null,
              termNumber: null,
              closedPreviousLoanCode: null,
              principalAmount: row.loanAmount,
              recoveryAmount: row.recoveryAmount,
              paidTillDate: 0,
              pendingBalance: 0,
              error: null,
            });
            continue;
          }

          // 1. Preclose previous active loan (full remaining received)
          const oldLoan = row.existingActiveLoan;
          const closureDate =
            row.loanStartDate >= oldLoan.start_date
              ? row.loanStartDate
              : preview.todayIST >= oldLoan.start_date
              ? preview.todayIST
              : oldLoan.start_date;

          const { error: closeErr } = await admin.rpc("close_or_preclose_loan", {
            p_loan_id: oldLoan.id,
            p_closure_type: "PRECLOSURE",
            p_closure_date: closureDate,
            p_settlement_amount: oldLoan.remaining_contractual_repayment,
            p_adjustment_amount: 0,
            p_adjustment_reason: null,
            p_payment_mode: "CASH",
            p_payment_reference: null,
            p_remarks: `Closed via Bulk Process before starting Term #${row.nextTermNumber}`,
            p_actor_id: actor.userId,
            p_idempotency_key: `BULK-CLOSE-${oldLoan.id}`,
          });
          if (closeErr) throw new Error(closeErr.message);

          const { data: existingApp } = await admin
            .from("daily_collection_approvals")
            .select("id")
            .eq("collection_date", closureDate)
            .eq("status", "APPROVED")
            .maybeSingle();
          if (existingApp) {
            await refreshApprovalTotalsForDate(admin, closureDate, actor.userId);
          }

          // 2. Create new Term #N loan
          const createdLoan = (await createLoanWithScheduleSafe(admin, {
            customerId: row.existingCustomerId,
            planId: row.matchedPlan?.id ?? null,
            planName: row.matchedPlan?.name ?? `${row.loanTenure} Days Plan`,
            principalAmount: row.loanAmount,
            dailyInstallment: row.perDayCollection,
            durationDays: row.loanTenure,
            totalRepayment: row.recoveryAmount,
            startDate: row.dailyCollectionStartDate,
            historicalReceived: 0,
            markPaidFromStart: markPaid,
            notes: row.notes || `Bulk imported Term #${row.nextTermNumber}`,
            actorId: actor.userId,
          })) as Record<string, unknown>;

          const paid = Number(createdLoan.total_actual_received ?? 0);
          const pending = Number(createdLoan.remaining_contractual_repayment ?? 0);
          renewedTermsCreated += 1;
          totalDisbursed += row.loanAmount;
          totalRecovery += row.recoveryAmount;
          totalPaidTillDate += paid;
          totalPending += pending;

          results.push({
            rowNumber: row.rowNumber,
            name: row.name,
            status: "RENEWED_TERM",
            loanCode: String(createdLoan.loan_code ?? ""),
            termNumber: Number(createdLoan.term_number ?? row.nextTermNumber),
            closedPreviousLoanCode: oldLoan.loan_code,
            principalAmount: row.loanAmount,
            recoveryAmount: row.recoveryAmount,
            paidTillDate: paid,
            pendingBalance: pending,
            error: null,
          });
          continue;
        }

        if (row.classification === "EXISTING_CLOSED" && row.existingCustomerId) {
          // Ensure customer is ACTIVE if previously archived? Keep status safe and create loan
          const createdLoan = (await createLoanWithScheduleSafe(admin, {
            customerId: row.existingCustomerId,
            planId: row.matchedPlan?.id ?? null,
            planName: row.matchedPlan?.name ?? `${row.loanTenure} Days Plan`,
            principalAmount: row.loanAmount,
            dailyInstallment: row.perDayCollection,
            durationDays: row.loanTenure,
            totalRepayment: row.recoveryAmount,
            startDate: row.dailyCollectionStartDate,
            historicalReceived: 0,
            markPaidFromStart: markPaid,
            notes: row.notes || `Bulk imported Term #${row.nextTermNumber}`,
            actorId: actor.userId,
          })) as Record<string, unknown>;

          const paid = Number(createdLoan.total_actual_received ?? 0);
          const pending = Number(createdLoan.remaining_contractual_repayment ?? 0);
          existingClosedLoansCreated += 1;
          totalDisbursed += row.loanAmount;
          totalRecovery += row.recoveryAmount;
          totalPaidTillDate += paid;
          totalPending += pending;

          results.push({
            rowNumber: row.rowNumber,
            name: row.name,
            status: "CREATED_EXISTING_CLOSED",
            loanCode: String(createdLoan.loan_code ?? ""),
            termNumber: Number(createdLoan.term_number ?? row.nextTermNumber),
            closedPreviousLoanCode: null,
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
            notes: row.notes || "Bulk imported loan",
            actorId: actor.userId,
          })) as Record<string, unknown>;
        } catch (loanErr) {
          await admin.from("customers").delete().eq("id", insertedCust.id);
          throw loanErr;
        }

        await admin.from("audit_logs").insert({
          entity_type: "CUSTOMER",
          entity_id: insertedCust.id,
          action: "CUSTOMER_CREATED",
          new_value: insertedCust,
          reason: "Bulk CSV import",
          customer_id: insertedCust.id,
          loan_id: String(createdLoan.id ?? "") || null,
          actor_profile_id: actor.userId,
          actor_role: actor.profile.role,
        });

        const paid = Number(createdLoan.total_actual_received ?? 0);
        const pending = Number(createdLoan.remaining_contractual_repayment ?? 0);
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
          principalAmount: row.loanAmount,
          recoveryAmount: row.recoveryAmount,
          paidTillDate: 0,
          pendingBalance: 0,
          error: rowErr instanceof Error ? rowErr.message : String(rowErr),
        });
      }
    }

    const summary = {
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
    };

    await admin.from("audit_logs").insert({
      entity_type: "SYSTEM",
      action: "BULK_PROCESS_COMPLETED",
      new_value: summary,
      reason: `Bulk CSV import: ${summary.succeededCount} succeeded, ${summary.skippedCount} skipped, ${summary.failedCount} failed`,
      actor_profile_id: actor.userId,
      actor_role: actor.profile.role,
    });

    return NextResponse.json({ summary, results });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

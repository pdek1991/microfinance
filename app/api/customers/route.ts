import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createCustomerSchema } from "@/lib/validation/schemas";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { syncTenureCompletions } from "@/lib/collections/backfill";
import { createLoanWithScheduleSafe } from "@/lib/loans/create-loan";
import { findMarathiCustomerMatches, marathiSearchIncludes } from "@/lib/names/marathi-match";
import { compareByLoanStartDateAsc } from "@/lib/calculations/sort";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() ?? "";
    const status = searchParams.get("status") ?? "ALL";

    await syncTenureCompletions(admin, getTodayIST(), null);

    const data = await fetchAllRows(() => {
      let query = admin
        .from("customers")
        .select(
          "*, loans(id, loan_code, term_number, plan_id, plan_name_snapshot, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, start_date, expected_end_date, closed_date, status, created_at)"
        )
        .order("registration_date", { ascending: true });

      if (status !== "ALL") {
        query = query.eq("status", status);
      }
      return query;
    });

    let customers = data.map((c) => ({
      ...c,
      loans: [...(c.loans ?? [])].sort((a, b) => (b.term_number ?? 1) - (a.term_number ?? 1)),
    }));

    customers.sort((a, b) => {
      const aPrimary = a.loans.find((l: { status?: string }) => l.status === "ACTIVE") ?? a.loans[0] ?? null;
      const bPrimary = b.loans.find((l: { status?: string }) => l.status === "ACTIVE") ?? b.loans[0] ?? null;
      return compareByLoanStartDateAsc(
        {
          start_date: aPrimary?.start_date,
          registration_date: a.registration_date,
          created_at: aPrimary?.created_at ?? a.created_at,
          loan_code: aPrimary?.loan_code,
          customer_code: a.customer_code,
          full_name: a.full_name,
          id: a.id,
        },
        {
          start_date: bPrimary?.start_date,
          registration_date: b.registration_date,
          created_at: bPrimary?.created_at ?? b.created_at,
          loan_code: bPrimary?.loan_code,
          customer_code: b.customer_code,
          full_name: b.full_name,
          id: b.id,
        }
      );
    });

    if (q) {
      const lower = q.toLowerCase();
      customers = customers.filter((c) => {
        const matchCustomer =
          marathiSearchIncludes(c.full_name, q) ||
          c.customer_code.toLowerCase().includes(lower) ||
          (c.mobile_number ?? "").toLowerCase().includes(lower) ||
          (c.address ?? "").toLowerCase().includes(lower);
        const matchLoan = (c.loans ?? []).some(
          (l: { loan_code?: string; plan_name_snapshot?: string; status?: string }) =>
            (l.loan_code ?? "").toLowerCase().includes(lower) ||
            (l.plan_name_snapshot ?? "").toLowerCase().includes(lower) ||
            (l.status ?? "").toLowerCase().includes(lower)
        );
        return matchCustomer || matchLoan;
      });
    }

    return NextResponse.json({ customers });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  let newlyCreatedCustomerId: string | null = null;
  const admin = createAdminClient();

  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = createCustomerSchema.parse(body);

    const normalizedName = parsed.full_name.trim();

    const allExisting = await fetchAllRows<{
      id: string;
      customer_code: string;
      full_name: string;
      status: string;
      loans: Array<{ id: string; loan_code: string; status: string }>;
    }>(() =>
      admin
        .from("customers")
        .select("id, customer_code, full_name, status, loans(id, loan_code, status)")
        .order("id", { ascending: true })
    );

    const marathiLookup = findMarathiCustomerMatches(normalizedName, allExisting);
    const exactMatch = marathiLookup.exactMatch ?? marathiLookup.highConfidenceMatch;

    if (!exactMatch && marathiLookup.uncertainMatches.length > 0 && !body?.confirm_distinct_name) {
      const suggestions = marathiLookup.uncertainMatches
        .map((m) => `${m.customer.full_name} (${m.customer.customer_code})`)
        .join(", ");
      return NextResponse.json(
        {
          error: "AMBIGUOUS_CUSTOMER",
          message: `Similar Marathi name(s) found: ${suggestions}. Confirm if this is a different customer before creating.`,
          message_mr: `याच्याशी साधर्म्य असणारे नाव आधीच आहे: ${suggestions}. कृपया खात्री करा.`,
          uncertainMatches: marathiLookup.uncertainMatches.map((m) => ({
            id: m.customer.id,
            customer_code: m.customer.customer_code,
            full_name: m.customer.full_name,
            score: m.score,
          })),
        },
        { status: 409 }
      );
    }

    let customer = exactMatch;
    const isBrandNewCustomer = !exactMatch;

    if (exactMatch) {
      const hasActive = (exactMatch.loans ?? []).some((l: { status: string }) => l.status === "ACTIVE");
      if (hasActive) {
        throw new Error(
          `ACTIVE_LOAN_EXISTS: Customer "${exactMatch.full_name}" already exists with an open active loan. Close the existing loan before adding a new one.`
        );
      }
      if (!parsed.allow_existing_closed_customer) {
        throw new Error(
          `DUPLICATE_CUSTOMER_NAME: Customer "${exactMatch.full_name}" already exists. Duplicate customer names are not allowed.`
        );
      }
    } else {
      const { data: inserted, error } = await admin
        .from("customers")
        .insert({
          full_name: normalizedName,
          mobile_number: parsed.mobile_number ?? "",
          address: parsed.address ?? "",
          registration_date: parsed.registration_date ?? parsed.start_date ?? getTodayIST(),
          reference_id: parsed.reference_id ?? null,
          notes: parsed.notes ?? null,
          created_by: actor.userId,
          updated_by: actor.userId,
        })
        .select("*")
        .single();

      if (error || !inserted) {
        if (error?.message?.toLowerCase().includes("idx_customers_unique_name")) {
          throw new Error(
            `DUPLICATE_CUSTOMER_NAME: Customer "${normalizedName}" already exists.`
          );
        }
        throw new Error(`DATABASE_ERROR: ${error?.message}`);
      }
      customer = inserted;
      newlyCreatedCustomerId = inserted.id;
    }

    let createdLoan = null;
    if (
      customer &&
      (parsed.create_loan ||
        parsed.plan_id ||
        (parsed.principal_amount && parsed.daily_installment && parsed.duration_days))
    ) {
      try {
        createdLoan = await createLoanWithScheduleSafe(admin, {
          customerId: customer.id,
          planId: parsed.plan_id ?? null,
          planName: parsed.plan_name ?? null,
          principalAmount: parsed.principal_amount ?? null,
          dailyInstallment: parsed.daily_installment ?? null,
          durationDays: parsed.duration_days ?? null,
          totalRepayment: parsed.total_repayment ?? null,
          startDate: parsed.start_date ?? parsed.registration_date ?? getTodayIST(),
          historicalReceived: parsed.historical_received ?? 0,
          markPaidFromStart: parsed.mark_paid_from_start !== false,
          notes: parsed.notes ?? null,
          actorId: actor.userId,
        });
      } catch (loanErr) {
        // Roll back newly inserted customer (no audit_log or loan exists yet) so zero orphan customer remains!
        if (newlyCreatedCustomerId) {
          await admin.from("customers").delete().eq("id", newlyCreatedCustomerId);
          newlyCreatedCustomerId = null;
        }
        throw loanErr;
      }
    }

    // Write CUSTOMER_CREATED audit log only AFTER loan creation succeeded
    if (isBrandNewCustomer && customer) {
      await admin.from("audit_logs").insert({
        entity_type: "CUSTOMER",
        entity_id: customer.id,
        action: "CUSTOMER_CREATED",
        new_value: customer,
        reason: "New customer registered",
        customer_id: customer.id,
        loan_id: createdLoan ? String((createdLoan as Record<string, unknown>).id ?? "") || null : null,
        actor_profile_id: actor.userId,
        actor_role: actor.profile.role,
      });
    }

    return NextResponse.json({ customer, loan: createdLoan }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

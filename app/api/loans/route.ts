import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") ?? "ALL";
    const customerId = searchParams.get("customerId");
    const q = searchParams.get("q")?.trim() ?? "";

    let query = admin
      .from("loans")
      .select("*, customers(id, customer_code, full_name, mobile_number)")
      .order("created_at", { ascending: false });

    if (status !== "ALL") query = query.eq("status", status);
    if (customerId) query = query.eq("customer_id", customerId);

    const { data, error } = await query;
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    let loans = data ?? [];
    if (q) {
      const lower = q.toLowerCase();
      loans = loans.filter((l) => {
        const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        return (
          l.loan_code.toLowerCase().includes(lower) ||
          (cust?.full_name ?? "").toLowerCase().includes(lower) ||
          (cust?.customer_code ?? "").toLowerCase().includes(lower) ||
          (cust?.mobile_number ?? "").includes(q)
        );
      });
    }

    return NextResponse.json({ loans });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN", "STAFF"]);
    const body = await request.json();
    const parsed = createLoanSchema.parse(body);

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("create_loan_with_schedule", {
      p_customer_id: parsed.customer_id,
      p_plan_id: parsed.plan_id,
      p_start_date: parsed.start_date,
      p_notes: parsed.notes ?? null,
      p_actor_id: actor.userId,
    });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({ loan: data }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

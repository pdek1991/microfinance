import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";
import { generateCsvContent } from "@/lib/reports/csv-generator";
import { marathiSearchIncludes } from "@/lib/names/marathi-match";

export async function GET(request: NextRequest) {
  try {
    await requireRole(["ADMIN"]);
    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get("entityType");
    const action = searchParams.get("action");
    const customerId = searchParams.get("customerId");
    const batchId = searchParams.get("batchId")?.trim() || "";
    const from = searchParams.get("from")?.trim() || "";
    const to = searchParams.get("to")?.trim() || "";
    const q = searchParams.get("q")?.trim() || "";
    const format = searchParams.get("format") || "json";
    const limit = Math.min(1000, Number.parseInt(searchParams.get("limit") || (format === "csv" ? "1000" : "200"), 10));

    const admin = createAdminClient();
    let query = admin
      .from("audit_logs")
      .select("*, profiles(full_name, email, username), customers(customer_code, full_name), loans(loan_code)")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (entityType && entityType !== "ALL") query = query.eq("entity_type", entityType);
    if (action && action !== "ALL") query = query.eq("action", action);
    if (customerId && customerId !== "ALL") query = query.eq("customer_id", customerId);
    if (from) query = query.gte("created_at", `${from}T00:00:00+05:30`);
    if (to) query = query.lte("created_at", `${to}T23:59:59+05:30`);

    const { data, error } = await query;
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);

    let logs = (data ?? []) as Array<Record<string, unknown>>;

    if (batchId) {
      logs = logs.filter((l) => {
        const nv = l.new_value as Record<string, unknown> | null;
        const b = String(l.batch_id ?? nv?.batch_id ?? "");
        const r = String(l.reason ?? "");
        return b.toLowerCase().includes(batchId.toLowerCase()) || r.toLowerCase().includes(batchId.toLowerCase());
      });
    }

    if (q) {
      const lower = q.toLowerCase();
      logs = logs.filter((l) => {
        const c = (Array.isArray(l.customers) ? l.customers[0] : l.customers) as { full_name?: string; customer_code?: string } | null;
        const loan = (Array.isArray(l.loans) ? l.loans[0] : l.loans) as { loan_code?: string } | null;
        const nv = l.new_value as Record<string, unknown> | null;
        const ov = l.original_value as Record<string, unknown> | null;
        const custName = c?.full_name ?? String(nv?.customer_name ?? ov?.customer_name ?? "");
        return (
          marathiSearchIncludes(custName, q) ||
          String(c?.customer_code ?? nv?.customer_code ?? "").toLowerCase().includes(lower) ||
          String(loan?.loan_code ?? nv?.loan_code ?? "").toLowerCase().includes(lower) ||
          String(l.action ?? "").toLowerCase().includes(lower) ||
          String(l.reason ?? "").toLowerCase().includes(lower) ||
          String(nv?.batch_id ?? "").toLowerCase().includes(lower)
        );
      });
    }

    if (format === "csv") {
      const csv = generateCsvContent(
        [
          "Timestamp",
          "Batch ID",
          "Entity Type",
          "Action",
          "Customer Code",
          "Customer Name",
          "Loan Code",
          "Field",
          "Previous Value",
          "New Value",
          "Reason",
          "Actor",
        ],
        logs.map((l) => {
          const p = (Array.isArray(l.profiles) ? l.profiles[0] : l.profiles) as { username?: string; email?: string; full_name?: string } | null;
          const c = (Array.isArray(l.customers) ? l.customers[0] : l.customers) as { full_name?: string; customer_code?: string } | null;
          const loan = (Array.isArray(l.loans) ? l.loans[0] : l.loans) as { loan_code?: string } | null;
          const nv = l.new_value as Record<string, unknown> | null;
          const ov = l.original_value as Record<string, unknown> | null;
          return [
            String(l.created_at ?? ""),
            String(l.batch_id ?? nv?.batch_id ?? ""),
            String(l.entity_type ?? ""),
            String(l.action ?? ""),
            c?.customer_code ?? String(nv?.customer_code ?? ov?.customer_code ?? ""),
            c?.full_name ?? String(nv?.customer_name ?? ov?.customer_name ?? ""),
            loan?.loan_code ?? String(nv?.loan_code ?? ov?.loan_code ?? ""),
            String(l.field_name ?? ""),
            ov ? JSON.stringify(ov) : "",
            nv ? JSON.stringify(nv) : "",
            String(l.reason ?? ""),
            p?.username || p?.full_name || p?.email || "",
          ];
        })
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="audit-report-${from || "all"}-to-${to || "all"}.csv"`,
        },
      });
    }

    return NextResponse.json({ logs });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

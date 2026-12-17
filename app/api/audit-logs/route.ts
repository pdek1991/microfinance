import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    await requireRole(["ADMIN"]);
    const { searchParams } = new URL(request.url);
    const entityType = searchParams.get("entityType");
    const limit = Math.min(200, Number.parseInt(searchParams.get("limit") || "100", 10));

    const admin = createAdminClient();
    let query = admin
      .from("audit_logs")
      .select("*, profiles(full_name, email, username)")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (entityType && entityType !== "ALL") {
      query = query.eq("entity_type", entityType);
    }

    const { data, error } = await query;
    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    return NextResponse.json({ logs: data ?? [] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

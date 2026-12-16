import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET() {
  try {
    const actor = await requireAuthenticatedActor();
    return NextResponse.json({ profile: actor.profile });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

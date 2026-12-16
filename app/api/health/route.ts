import { NextResponse } from "next/server";
import { getTodayIST } from "@/lib/calculations/date";

export async function GET() {
  return NextResponse.json({
    ok: true,
    timezone: "Asia/Kolkata",
    businessDateIST: getTodayIST(),
    timestamp: new Date().toISOString(),
  });
}

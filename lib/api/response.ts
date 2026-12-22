import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError, getBilingualError } from "@/lib/permissions/roles";

export function apiErrorResponse(err: unknown) {
  if (err instanceof AuthorizationError) {
    return NextResponse.json(
      {
        error: err.code,
        message: err.message,
        message_mr: err.messageMr,
      },
      { status: err.status }
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: err.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; "),
        message_mr: "कृपया सर्व आवश्यक माहिती अचूक भरा.",
        details: err.errors,
      },
      { status: 400 }
    );
  }

  const rawMsg = err instanceof Error ? err.message : String(err);
  const codeMatch = /^([A-Z_]+):/.exec(rawMsg);
  const code = codeMatch ? codeMatch[1] : "DATABASE_ERROR";
  const bilingual = getBilingualError(code);

  const status =
    code === "DUPLICATE_PAYMENT" ||
    code === "ACTIVE_LOAN_EXISTS" ||
    code === "DUPLICATE_CUSTOMER_NAME" ||
    code === "DUPLICATE_PLAN_NAME" ||
    code === "DUPLICATE_PLAN_CODE"
      ? 409
      : code === "UNAUTHORIZED" || code === "FORBIDDEN"
      ? 403
      : code.endsWith("_NOT_FOUND")
      ? 404
      : 400;

  const messageMr =
    code === "DATABASE_ERROR" && rawMsg
      ? `${bilingual.mr} (${rawMsg})`
      : bilingual.mr;

  return NextResponse.json(
    {
      error: code,
      message: rawMsg || bilingual.en,
      message_mr: messageMr,
    },
    { status }
  );
}

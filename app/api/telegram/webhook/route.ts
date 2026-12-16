import { NextRequest, NextResponse } from "next/server";
import { processTelegramWebhookUpdate, type TelegramUpdatePayload } from "@/lib/telegram/service";

export async function POST(request: NextRequest) {
  try {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (expectedSecret) {
      const provided = request.headers.get("x-telegram-bot-api-secret-token");
      if (provided !== expectedSecret) {
        return NextResponse.json(
          { ok: false, error: "UNAUTHORIZED_WEBHOOK" },
          { status: 401 }
        );
      }
    }

    const payload = (await request.json()) as TelegramUpdatePayload;
    if (!payload || typeof payload.update_id !== "number") {
      return NextResponse.json({ ok: false, error: "INVALID_UPDATE" }, { status: 400 });
    }

    const result = await processTelegramWebhookUpdate(payload);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Webhook processing error" },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { telegramSettingsSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { resolveTelegramConfig } from "@/lib/telegram/notify";

export async function GET() {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const cfg = await resolveTelegramConfig(admin);

    let logs: unknown[] = [];
    try {
      const { data } = await admin
        .from("telegram_notification_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20);
      logs = data ?? [];
    } catch {
      logs = [];
    }

    return NextResponse.json({
      configured: cfg.configured,
      source: cfg.source,
      sendOnApproval: cfg.sendOnApproval,
      hasChatId: Boolean(cfg.chatId),
      chatId: cfg.chatId,
      logs,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = telegramSettingsSchema.parse(body);

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("telegram_bot_settings")
      .select("bot_token, chat_id")
      .eq("setting_key", "default")
      .maybeSingle();

    const { data, error } = await admin
      .from("telegram_bot_settings")
      .upsert(
        {
          setting_key: "default",
          bot_token: parsed.bot_token?.trim() || existing?.bot_token || null,
          chat_id: parsed.chat_id?.trim() || existing?.chat_id || null,
          send_on_approval: parsed.send_on_approval,
          is_active: parsed.is_active,
          updated_by: actor.userId,
        },
        { onConflict: "setting_key" }
      )
      .select("id, setting_key, chat_id, send_on_approval, is_active, updated_at")
      .single();

    if (error) {
      throw new Error(`DATABASE_ERROR: ${error.message}`);
    }

    return NextResponse.json({ settings: data });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

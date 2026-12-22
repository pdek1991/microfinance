import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAllUsersTransactionsReportData } from "@/lib/reports/all-users-report";
import { generateAllUsersTransactionsPdf } from "@/lib/reports/pdf-generator";
import { formatINR } from "@/lib/calculations/money";
import { formatDateDDMMYYYY } from "@/lib/calculations/date";

export interface TelegramConfigResolution {
  configured: boolean;
  botToken: string | null;
  chatId: string | null;
  sendOnApproval: boolean;
  source: "ENV" | "SUPABASE_VAULT" | "DB_SETTINGS" | "DISABLED" | "NOT_CONFIGURED";
}

export interface TelegramSendResult {
  status: "SENT" | "FAILED" | "SKIPPED" | "NOT_CONFIGURED";
  message: string;
  messageId?: number | null;
  source?: string;
}

export async function resolveTelegramConfig(
  admin: SupabaseClient
): Promise<TelegramConfigResolution> {
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
  const envChatId =
    process.env.TELEGRAM_GROUP_ID?.trim() ||
    process.env.TELEGRAM_CHAT_ID?.trim() ||
    process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() ||
    null;

  let sendOnApproval = true;
  let dbToken: string | null = null;
  let dbChatId: string | null = null;
  let rpcSource: string | null = null;

  try {
    const { data, error } = await admin.rpc("get_telegram_config");
    if (!error && data) {
      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        if (row.source === "DISABLED") {
          return {
            configured: false,
            botToken: null,
            chatId: null,
            sendOnApproval: false,
            source: "DISABLED",
          };
        }
        dbToken = row.bot_token || null;
        dbChatId = row.chat_id || null;
        if (typeof row.send_on_approval === "boolean") {
          sendOnApproval = row.send_on_approval;
        }
        rpcSource = row.source || null;
      }
    }
  } catch {
    // RPC may not exist yet before running 007 migration
  }

  // Direct table fallback if RPC not deployed yet
  if (!dbToken && !dbChatId) {
    try {
      const { data: settings } = await admin
        .from("telegram_bot_settings")
        .select("bot_token, chat_id, send_on_approval, is_active")
        .eq("setting_key", "default")
        .maybeSingle();
      if (settings) {
        if (!settings.is_active) {
          return {
            configured: false,
            botToken: null,
            chatId: null,
            sendOnApproval: false,
            source: "DISABLED",
          };
        }
        dbToken = settings.bot_token?.trim() || null;
        dbChatId = settings.chat_id?.trim() || null;
        sendOnApproval = settings.send_on_approval ?? true;
        rpcSource = "DB_SETTINGS";
      }
    } catch {
      // Table may not exist yet
    }
  }

  const botToken = dbToken || envToken;
  const chatId = dbChatId || envChatId;

  if (botToken && chatId) {
    return {
      configured: true,
      botToken,
      chatId,
      sendOnApproval,
      source:
        dbToken && dbChatId
          ? (rpcSource as TelegramConfigResolution["source"]) || "DB_SETTINGS"
          : envToken && envChatId
          ? "ENV"
          : (rpcSource as TelegramConfigResolution["source"]) || "DB_SETTINGS",
    };
  }

  return {
    configured: false,
    botToken,
    chatId,
    sendOnApproval,
    source: "NOT_CONFIGURED",
  };
}

export async function sendDailyPdfReportToTelegram(
  admin: SupabaseClient,
  params: {
    fromISO: string;
    toISO: string;
    scope?: "all" | "user";
    customerId?: string | null;
    loanId?: string | null;
    approvalId?: string | null;
    actorId?: string | null;
    notificationType?: "DAILY_APPROVAL_PDF" | "MANUAL_REPORT_PDF";
    lang?: "mr" | "en";
    forceSend?: boolean;
  }
): Promise<TelegramSendResult> {
  const cfg = await resolveTelegramConfig(admin);
  const notificationType = params.notificationType ?? "DAILY_APPROVAL_PDF";

  if (cfg.source === "DISABLED" || (!cfg.sendOnApproval && !params.forceSend)) {
    return {
      status: "SKIPPED",
      message: "Telegram auto-send on approval is disabled in settings.",
      source: cfg.source,
    };
  }

  if (!cfg.configured || !cfg.botToken || !cfg.chatId) {
    try {
      await admin.from("telegram_notification_logs").insert({
        collection_date: params.toISO,
        approval_id: params.approvalId ?? null,
        notification_type: notificationType,
        chat_id: cfg.chatId ?? null,
        delivery_status: "SKIPPED",
        error_message: "TELEGRAM_BOT_TOKEN or TELEGRAM_GROUP_ID/TELEGRAM_CHAT_ID is not configured.",
        triggered_by: params.actorId ?? null,
      });
    } catch {
      // Ignore if table not migrated yet
    }
    return {
      status: "NOT_CONFIGURED",
      message:
        "Telegram bot token or chat ID is not configured in environment / Supabase Vault / Settings.",
      source: cfg.source,
    };
  }

  const lang = params.lang === "en" ? "en" : "mr";
  const reportData = await buildAllUsersTransactionsReportData(admin, {
    fromISO: params.fromISO,
    toISO: params.toISO,
    scope: params.scope ?? "all",
    customerId: params.customerId ?? null,
    loanId: params.loanId ?? null,
    lang,
  });

  // Always put each user on a separate A4 page for multi-day / month-to-date all-users Telegram PDFs
  if ((params.scope ?? "all") === "all" && params.fromISO !== params.toISO) {
    reportData.separatePagePerUser = true;
  }

  const pdfBuffer = await generateAllUsersTransactionsPdf(reportData);
  const fileName =
    params.fromISO === params.toISO
      ? `daily-collection-${params.fromISO}.pdf`
      : `monthly-collection-${params.fromISO}-to-${params.toISO}.pdf`;

  const dateLabel =
    params.fromISO === params.toISO
      ? formatDateDDMMYYYY(params.fromISO)
      : `${formatDateDDMMYYYY(params.fromISO)} - ${formatDateDDMMYYYY(params.toISO)}`;

  const caption = [
    `<b>📊 Microfinance Collection Report (${dateLabel})</b>`,
    reportData.separatePagePerUser
      ? `📄 Format: <b>Each user on a separate page (month-to-date)</b>`
      : `📄 Format: <b>Daily summary</b>`,
    `✅ Paid: <b>${reportData.totals.paidCount}</b> | ⚠️ Partial: <b>${reportData.totals.partialCount}</b> | ❌ Unpaid/Missed: <b>${reportData.totals.missedCount + reportData.totals.pendingCount}</b>`,
    `🏁 Loans Completed: <b>${reportData.totals.completedLoansCount}</b> | 🔍 Mismatches: <b>${reportData.totals.mismatchCount}</b>`,
    `💰 Collected: <b>${formatINR(reportData.totals.totalCollectedPeriod)}</b> / ${formatINR(reportData.totals.totalExpectedPeriod)}`,
    `📌 Status: <b>${reportData.approvalStatus ?? "APPROVED"}</b>`,
  ].join("\n");

  let targetChatId = cfg.chatId;

  const postDocument = async (chatIdToUse: string) => {
    const form = new FormData();
    form.append("chat_id", chatIdToUse);
    form.append(
      "document",
      new Blob([new Uint8Array(pdfBuffer)], { type: "application/pdf" }),
      fileName
    );
    form.append("caption", caption);
    form.append("parse_mode", "HTML");

    const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendDocument`, {
      method: "POST",
      body: form,
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      parameters?: { migrate_to_chat_id?: number };
      result?: { message_id?: number };
    };
    return { res, json };
  };

  try {
    let { res: tgRes, json: tgJson } = await postDocument(targetChatId);

    // Handle Telegram group -> supergroup upgrade automatically using migrate_to_chat_id
    if ((!tgRes.ok || !tgJson.ok) && tgJson.parameters?.migrate_to_chat_id) {
      targetChatId = String(tgJson.parameters.migrate_to_chat_id);
      try {
        const { data: existingSettings } = await admin
          .from("telegram_bot_settings")
          .select("bot_token, send_on_approval, is_active")
          .eq("setting_key", "default")
          .maybeSingle();

        await admin.from("telegram_bot_settings").upsert(
          {
            setting_key: "default",
            bot_token: existingSettings?.bot_token ?? cfg.botToken,
            chat_id: targetChatId,
            send_on_approval: existingSettings?.send_on_approval ?? true,
            is_active: existingSettings?.is_active ?? true,
            updated_by: params.actorId ?? null,
          },
          { onConflict: "setting_key" }
        );
      } catch {
        // Ignore if table not created yet; retry still proceeds with migrated chat ID
      }
      ({ res: tgRes, json: tgJson } = await postDocument(targetChatId));
    }

    if (!tgRes.ok || !tgJson.ok) {
      const errMsg = tgJson.description || `HTTP ${tgRes.status}`;
      try {
        await admin.from("telegram_notification_logs").insert({
          collection_date: params.toISO,
          approval_id: params.approvalId ?? null,
          notification_type: notificationType,
          chat_id: targetChatId,
          file_name: fileName,
          caption,
          delivery_status: "FAILED",
          telegram_response: tgJson,
          error_message: errMsg,
          triggered_by: params.actorId ?? null,
        });
      } catch {
        // Ignore if table not created yet
      }
      await admin.from("audit_logs").insert({
        entity_type: "TELEGRAM_NOTIFICATION",
        action: "TELEGRAM_PDF_FAILED",
        new_value: { file_name: fileName, error: errMsg, chat_id: targetChatId },
        reason: errMsg,
        actor_profile_id: params.actorId ?? null,
      });
      return {
        status: "FAILED",
        message: `Telegram API error: ${errMsg}`,
        source: cfg.source,
      };
    }

    const messageId = tgJson.result?.message_id ?? null;
    try {
      await admin.from("telegram_notification_logs").insert({
        collection_date: params.toISO,
        approval_id: params.approvalId ?? null,
        notification_type: notificationType,
        chat_id: targetChatId,
        file_name: fileName,
        caption,
        delivery_status: "SENT",
        telegram_message_id: messageId,
        telegram_response: tgJson,
        triggered_by: params.actorId ?? null,
        sent_at: new Date().toISOString(),
      });
    } catch {
      // Ignore if table not created yet
    }
    await admin.from("audit_logs").insert({
      entity_type: "TELEGRAM_NOTIFICATION",
      action: "TELEGRAM_PDF_SENT",
      new_value: { file_name: fileName, message_id: messageId, chat_id: targetChatId },
      reason: `Daily colorful PDF sent to Telegram (${dateLabel})`,
      actor_profile_id: params.actorId ?? null,
    });

    return {
      status: "SENT",
      message: `Colorful PDF report sent to Telegram (Chat ${targetChatId}, Msg #${messageId ?? "-"})`,
      messageId,
      source: cfg.source,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    try {
      await admin.from("telegram_notification_logs").insert({
        collection_date: params.toISO,
        approval_id: params.approvalId ?? null,
        notification_type: notificationType,
        chat_id: targetChatId,
        file_name: fileName,
        caption,
        delivery_status: "FAILED",
        error_message: errMsg,
        triggered_by: params.actorId ?? null,
      });
    } catch {
      // Ignore
    }
    return {
      status: "FAILED",
      message: `Failed to send Telegram report: ${errMsg}`,
      source: cfg.source,
    };
  }
}
